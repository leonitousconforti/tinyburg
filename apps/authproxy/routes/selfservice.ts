import { DateTime, Duration, Effect, Layer, Option } from "effect";
import { HttpEffect, HttpServerResponse } from "effect/http";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { CookiePolicy, maybeCurrentSession } from "../cookies.ts";
import { ApiKey, Repository } from "../domain/model.ts";
import { SCOPE_CATALOG, SELF_SERVE_SCOPE_NAMES } from "../domain/scopes.ts";
import { SessionsRepository } from "../domain/sessions.ts";
import { AdminSessionCookie, CurrentSession, SelfServiceApi, SessionCookie } from "../shared/api.ts";
import { DEFAULT_RATE_LIMIT, MAX_KEYS_PER_USER } from "../shared/policy.ts";

const SessionCookieLive = Layer.effect(
    SessionCookie,
    Effect.gen(function* () {
        const sessions = yield* SessionsRepository;
        const cookiePolicy = yield* CookiePolicy;

        return Effect.fnUntraced(function* (httpEffect) {
            const currentSession = yield* maybeCurrentSession.pipe(
                Effect.provideService(SessionsRepository, sessions),
                Effect.provideService(CookiePolicy, cookiePolicy),
                Effect.mapError(() => new HttpApiError.InternalServerError())
            );

            if (Option.isNone(currentSession)) {
                return yield* new HttpApiError.Unauthorized();
            }

            yield* HttpEffect.appendPreResponseHandler((_request, response) =>
                Effect.succeed(HttpServerResponse.setHeader(response, "cache-control", "no-store"))
            );

            return yield* Effect.provideService(httpEffect, CurrentSession, { session: currentSession.value });
        });
    })
);

const AdminSessionCookieLive = Layer.effect(
    AdminSessionCookie,
    Effect.gen(function* () {
        const sessions = yield* SessionsRepository;
        const cookiePolicy = yield* CookiePolicy;

        return Effect.fnUntraced(function* (httpEffect) {
            const currentSession = yield* maybeCurrentSession.pipe(
                Effect.provideService(SessionsRepository, sessions),
                Effect.provideService(CookiePolicy, cookiePolicy),
                Effect.mapError(() => new HttpApiError.InternalServerError())
            );

            if (Option.isNone(currentSession)) {
                return yield* new HttpApiError.Unauthorized();
            }

            // Elevation is checked here and only here; the handlers behind
            // this middleware never see a plain session.
            const now = yield* DateTime.now;
            const elevated = currentSession.value.adminUntil.pipe(
                Option.map((until) => DateTime.isGreaterThan(until, now)),
                Option.getOrElse(() => false)
            );
            if (!elevated) {
                return yield* new HttpApiError.Forbidden();
            }

            yield* HttpEffect.appendPreResponseHandler((_request, response) =>
                Effect.succeed(HttpServerResponse.setHeader(response, "cache-control", "no-store"))
            );

            return yield* Effect.provideService(httpEffect, CurrentSession, { session: currentSession.value });
        });
    })
);

const ScopesGroupLive = HttpApiBuilder.group(SelfServiceApi, "ScopesGroup", (handlers) =>
    handlers.handle("catalog", () => Effect.succeed(SCOPE_CATALOG))
);

const SelfServiceGroupLive = HttpApiBuilder.group(
    SelfServiceApi,
    "SelfServiceGroup",
    Effect.fnUntraced(function* (handlers) {
        const repo = yield* Repository;

        /** Why a change found no key to make it to: an admin revoked the key, or the owner holds no such key. */
        const refuse = (owned: { readonly key: string; readonly ownerSub: string }) =>
            repo.findForOwner(owned).pipe(
                Effect.orDie,
                Effect.flatMap((found) =>
                    Effect.fail(Option.isSome(found) ? new HttpApiError.Forbidden() : new HttpApiError.NotFound())
                )
            );

        return handlers
            .handle("session", () => Effect.map(CurrentSession, ({ session }) => session))
            .handle("listKeys", () =>
                Effect.gen(function* () {
                    const { session } = yield* CurrentSession;
                    return yield* repo.listForOwner(session.sub);
                }).pipe(Effect.orDie)
            )
            .handle("createKey", ({ payload }) =>
                Effect.gen(function* () {
                    const { session } = yield* CurrentSession;

                    // Only the self-serve scopes may be self-served, and an
                    // empty key would be useless.
                    const scopes = new Set(payload.scopes);
                    const allowed =
                        scopes.size > 0 && payload.scopes.every((scope) => SELF_SERVE_SCOPE_NAMES.has(scope));
                    if (!allowed) {
                        return yield* new HttpApiError.BadRequest();
                    }

                    const newApiKey = yield* ApiKey.insert
                        .makeEffect({
                            scopes,
                            description: payload.description,
                            ownerSub: Option.some(session.sub),
                            rateLimitLimit: DEFAULT_RATE_LIMIT.limit,
                            rateLimitWindow: Duration.millis(DEFAULT_RATE_LIMIT.windowMillis),
                        })
                        .pipe(Effect.orDie);

                    const created = yield* repo
                        .insertForOwner(session.sub, MAX_KEYS_PER_USER, newApiKey)
                        .pipe(Effect.orDie);

                    return yield* Option.match(created, {
                        onNone: () => new HttpApiError.BadRequest(),
                        onSome: Effect.succeed,
                    });
                })
            )
            .handle("rotateKey", ({ params }) =>
                Effect.gen(function* () {
                    const { session } = yield* CurrentSession;
                    const owned = { key: params.key, ownerSub: session.sub };
                    const rotated = yield* repo.rotateForOwner(owned).pipe(Effect.orDie);

                    return yield* Option.match(rotated, {
                        onNone: () => refuse(owned),
                        onSome: Effect.succeed,
                    });
                })
            )
            .handle("revokeKey", ({ params }) =>
                Effect.gen(function* () {
                    const { session } = yield* CurrentSession;
                    const updated = yield* repo
                        .setRevokedForOwner({ key: params.key, ownerSub: session.sub, revoked: true })
                        .pipe(Effect.orDie);

                    return yield* Option.match(updated, {
                        onNone: () => new HttpApiError.NotFound(),
                        onSome: Effect.succeed,
                    });
                })
            )
            .handle("enableKey", ({ params }) =>
                Effect.gen(function* () {
                    const { session } = yield* CurrentSession;
                    const owned = { key: params.key, ownerSub: session.sub };
                    const updated = yield* repo.setRevokedForOwner({ ...owned, revoked: false }).pipe(Effect.orDie);

                    return yield* Option.match(updated, {
                        onNone: () => refuse(owned),
                        onSome: Effect.succeed,
                    });
                })
            )
            .handle("deleteKey", ({ params }) =>
                Effect.gen(function* () {
                    const { session } = yield* CurrentSession;
                    const owned = { key: params.key, ownerSub: session.sub };
                    const deleted = yield* repo.deleteForOwner(owned).pipe(Effect.orDie);

                    if (Option.isNone(deleted)) {
                        return yield* refuse(owned);
                    }
                })
            );
    })
);

const AdminGroupLive = HttpApiBuilder.group(
    SelfServiceApi,
    "AdminGroup",
    Effect.fnUntraced(function* (handlers) {
        const repo = yield* Repository;

        const orNotFound = Effect.flatMap(
            Option.match({
                onNone: () => Effect.fail(new HttpApiError.NotFound()),
                onSome: (apiKey: ApiKey) => Effect.succeed(apiKey),
            })
        );

        const change = (key: string, changes: Parameters<typeof repo.changeByKey>[0]["changes"]) =>
            repo.changeByKey({ key, changes }).pipe(Effect.orDie, orNotFound);

        return handlers
            .handle("listKeys", () => repo.listAll().pipe(Effect.orDie))
            .handle("scopes", ({ params, payload }) => change(params.key, { scopes: new Set(payload.scopes) }))
            .handle("rateLimit", ({ params, payload }) =>
                change(params.key, { rateLimitLimit: payload.limit, rateLimitWindow: payload.window })
            )
            .handle("revoke", ({ params }) => change(params.key, { revoked: true, revokedByAdmin: true }))
            .handle("enable", ({ params }) => change(params.key, { revoked: false, revokedByAdmin: false }))
            .handle("deleteKey", ({ params }) =>
                repo
                    .findById(params.key)
                    .pipe(
                        Effect.catchNoSuchElement,
                        Effect.orDie,
                        orNotFound,
                        Effect.andThen(repo.delete(params.key).pipe(Effect.orDie)),
                        Effect.asVoid
                    )
            );
    })
);

/**
 * @since 1.0.0
 * @category Api
 */
export const SelfServiceApiLive = HttpApiBuilder.layer(SelfServiceApi).pipe(
    Layer.provide(ScopesGroupLive),
    Layer.provide(SelfServiceGroupLive),
    Layer.provide(AdminGroupLive),
    Layer.provide(SessionCookieLive),
    Layer.provide(AdminSessionCookieLive)
);
