import { Context, DateTime, Duration, Effect, Layer, Option, Redacted, Schema } from "effect";
import { Headers, HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiError, HttpApiMiddleware, HttpApiSecurity } from "effect/http-api";
import { RateLimiter } from "effect/persistence";
import { SqlError } from "effect/sql";

import * as OAuthScope from "@yielded/auth/OAuthScope";

import { type ApiKey, ApiKeyValue, type CurrentApiKey, Repository } from "../domain/model.ts";

export class Authorization extends HttpApiMiddleware.Service<
    Authorization,
    {
        // Written out to mirror the neighboring signatures.
        // oxlint-disable-next-line typescript/no-redundant-type-constituents
        provides: CurrentApiKey & never;
    }
>()("Authorization", {
    error: [HttpApiError.Unauthorized, HttpApiError.Forbidden, HttpApiError.InternalServerError],
    security: {
        bearer: HttpApiSecurity.bearer,
    },
}) {}

/** Anything in the bearer slot that is not an API key is no key at all, not a
 * failed lookup. */
const isApiKey = Schema.is(ApiKeyValue);

/**
 * Whether holding `held` satisfies `requirement`, by name, exactly as
 * `@yielded/auth`'s OAuth server checks a token: every `allOf` scope held
 * and, when `anyOf` is present, at least one of those. A requirement with
 * neither, or with an empty `anyOf`, is satisfied by nothing.
 */
const isSatisfied = (requirement: OAuthScope.Requirement, held: ReadonlySet<string>): boolean => {
    const holds = (entry: OAuthScope.OAuthScope | OAuthScope.Described) =>
        held.has(typeof entry === "string" ? entry : entry.name);
    return (
        (requirement.allOf !== undefined || requirement.anyOf !== undefined) &&
        (requirement.allOf ?? []).every(holds) &&
        (requirement.anyOf === undefined || requirement.anyOf.some(holds))
    );
};

/**
 * What a key's calls are counted under. An owner's keys share a count, because
 * rotating a key, or deleting it and creating another, would otherwise start a
 * new one. The limit is part of it, so a key an admin gave a different limit
 * counts apart from the rest. So does a revoked key: its calls are refused
 * anyway, and whoever else has it could use up the count of its owner.
 */
const countedUnder = (apiKey: ApiKey): string =>
    apiKey.ownerSub.pipe(
        Option.filter(() => !apiKey.revoked),
        Option.match({
            onSome: (sub) => `${sub}:${apiKey.rateLimitLimit}:${Duration.toMillis(apiKey.rateLimitWindow)}`,
            onNone: () => apiKey.key,
        })
    );

/** A 500 says nothing to the caller, so the reason has to land in the log. */
const internalError = (error: unknown) =>
    Effect.logError("authorization failed", error).pipe(
        Effect.andThen(Effect.fail(new HttpApiError.InternalServerError()))
    );

/**
 * `unscoped` is what an endpoint without an `OAuthScope.Required` asks for.
 * Left out, such an endpoint is one no key may call.
 */
const make = (options: { readonly unscoped?: OAuthScope.Requirement }) =>
    Layer.effect(
        Authorization,
        Effect.gen(function* () {
            const repo = yield* Repository;
            const rateLimiter = yield* RateLimiter.make;

            const unauthenticatedLimit = 3;
            const unauthenticatedWindow = Duration.minutes(1);

            const seededNoneApiKeyEffect = repo.seededNoneApiKey.pipe(
                Effect.map((apiKey) => apiKey.key),
                Effect.catchNoSuchElement,
                Effect.map(Option.getOrUndefined)
            );

            const seededReadonlyApiKeyEffect = repo.seededReadonlyApiKey.pipe(
                Effect.map((apiKey) => apiKey.key),
                Effect.catchNoSuchElement,
                Effect.map(Option.getOrUndefined)
            );

            const catch429s = <A, E, R>(
                effect: Effect.Effect<A, E | RateLimiter.RateLimiterError, R>
            ): Effect.Effect<A | HttpServerResponse.HttpServerResponse, E | HttpApiError.InternalServerError, R> =>
                Effect.catchReason(
                    effect,
                    "RateLimiterError",
                    "RateLimitExceeded",
                    (rateLimitExceeded) =>
                        HttpServerResponse.raw("", {
                            status: 429,
                            contentLength: 0,
                            statusText: "Too Many Requests",
                            headers: {
                                "X-RateLimit-Limit": rateLimitExceeded.limit.toString(),
                                "X-RateLimit-Remaining": rateLimitExceeded.remaining.toString(),
                                "X-RateLimit-Reset": Duration.toSeconds(rateLimitExceeded.retryAfter).toString(),
                            },
                        }).pipe(Effect.succeed),
                    internalError
                );

            const catch500s = <A, E, R>(effect: Effect.Effect<A, E | SqlError.SqlError | Schema.SchemaError, R>) =>
                effect.pipe(
                    Effect.catchIf(Schema.isSchemaError, internalError),
                    Effect.catchIf(SqlError.isSqlError, internalError)
                );

            return {
                bearer: Effect.fnUntraced(
                    function* (next, { credential, endpoint }) {
                        const bearerToken = Redacted.value(credential);
                        const request = yield* HttpServerRequest.HttpServerRequest;
                        const maybeApiKey = isApiKey(bearerToken)
                            ? yield* repo.findById(bearerToken).pipe(Effect.catchNoSuchElement)
                            : Option.none();

                        const headers = request.headers;
                        const doConnectingIp = Headers.get(headers, "do-connecting-ip");

                        const seededNoneApiKey = yield* seededNoneApiKeyEffect;
                        const seededReadonlyApiKey = yield* seededReadonlyApiKeyEffect;

                        yield* rateLimiter.consume({
                            onExceeded: "fail",
                            algorithm: "fixed-window",
                            key: maybeApiKey.pipe(
                                Option.filter((apiKey) => apiKey.key !== seededNoneApiKey),
                                Option.filter((apiKey) => apiKey.key !== seededReadonlyApiKey),
                                Option.map(countedUnder),
                                Option.orElse(() => doConnectingIp),
                                Option.getOrElse(() => "unknown")
                            ),
                            limit: maybeApiKey.pipe(
                                Option.map((apiKey) => apiKey.rateLimitLimit),
                                Option.getOrElse(() => unauthenticatedLimit)
                            ),
                            window: maybeApiKey.pipe(
                                Option.map((apiKey) => apiKey.rateLimitWindow),
                                Option.getOrElse(() => unauthenticatedWindow)
                            ),
                        });

                        // The scopes that unlock this endpoint are read off the
                        // endpoint itself: the `OAuthScope.Required` annotation
                        // stamped on it in its game's sdk. A key needs one of
                        // them, by name, exactly. An endpoint carrying none
                        // takes the layer's `unscoped`, if it has one.
                        const requirement =
                            Context.getOrUndefined(endpoint.annotations, OAuthScope.Required) ?? options.unscoped;
                        const isAuthenticated = Option.isSome(maybeApiKey);
                        const isAuthorized =
                            isAuthenticated &&
                            requirement !== undefined &&
                            isSatisfied(requirement, maybeApiKey.value.scopes) &&
                            !maybeApiKey.value.revoked;

                        if (!isAuthenticated) return yield* new HttpApiError.Unauthorized();
                        else if (!isAuthorized) return yield* new HttpApiError.Forbidden();

                        const now = yield* DateTime.now;
                        const apiKeyLastUsedAt = maybeApiKey.value.lastUsedAt;

                        if (
                            Duration.isGreaterThanOrEqualTo(
                                DateTime.distance(apiKeyLastUsedAt, now),
                                Duration.minutes(1)
                            )
                        ) {
                            yield* repo.touchLastUsedAt(maybeApiKey.value.key);
                        }

                        return yield* next;
                    },
                    catch500s,
                    catch429s
                ),
            };
        })
    );

/**
 * For TinyTower and Classic, whose sdks scope every endpoint.
 */
export const AuthorizationLive = make({});

/**
 * For a game whose sdk leaves some reads unscoped, such as sync (and LEGO
 * Tower's trades). Those take `unscoped`, which is the game's `:read` scope or
 * the whole game. `DeviceNewPlayer` is unscoped too, but its handler refuses it
 * anyway.
 */
export const authorizationLiveFor = (unscoped: OAuthScope.Requirement) => make({ unscoped });
