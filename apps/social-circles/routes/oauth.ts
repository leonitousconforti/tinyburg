/**
 * "Sign in with Tinyburg", from the study's side.
 *
 * social-circles is an OIDC relying party of tinyburg.app: authorization code
 * plus PKCE, public client (the code challenge carries the proof, so no secret
 * is required). The protocol is `@yielded/oauth`'s, through the client in
 * `services/tinyburg.ts`; what is left here is the cookies and the session.
 *
 * Of what the round trip yields, the refresh token is what is kept. It goes in
 * `tower_grants`, where both the dashboard and the scheduled crawl get their
 * access tokens from (`services/towers.ts`).
 */

import { DateTime, Effect, Layer, Option, Redacted, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import * as OAuth from "@yielded/oauth/OAuth";

import { CookiePolicy, SESSION_COOKIE_NAME, maybeCurrentSession } from "../cookies.ts";
import { randomSecret, sha256 } from "../crypto.ts";
import { REQUIRED_SCOPES } from "../domain/games.ts";
import { SessionsRepository } from "../domain/sessions.ts";
import { TinyburgClient } from "../services/tinyburg.ts";
import { TinyburgTowers } from "../services/towers.ts";

const STATE_COOKIE_NAME = "social_circles_oauth_state";
const CODE_VERIFIER_COOKIE_NAME = "social_circles_oauth_code_verifier";
const NONCE_COOKIE_NAME = "social_circles_oauth_nonce";
const RETURN_TO_COOKIE_NAME = "social_circles_oauth_return_to";

/**
 * What the study asks a participant to grant, derived from the game catalog
 * rather than written out here.
 *
 * Per readable game, `list_accounts` and `pull_save` let the study see which
 * towers a participant has linked and read their saves; `offline_access` lets
 * it keep doing so on a schedule. Two leaves per game rather than a whole
 * `:read` branch: a research project has no business with anyone's snapshots,
 * gifts or visits, let alone overwriting a tower, and the consent screen says
 * exactly what is asked for in as many words.
 *
 * Reading it off the catalog is what stops the sign-in asking for one game
 * while the crawler reads another.
 */
const SCOPES = REQUIRED_SCOPES;

/** Where a fresh sign-in lands when nothing better was asked for. */
const HOME_AFTER_LOGIN = "/towers";

const isLocalPath = (value: string): boolean => {
    const NOWHERE = "https://social-circles.invalid";
    if (!value.startsWith("/")) return false;
    try {
        return new URL(value, NOWHERE).origin === NOWHERE;
    } catch {
        return false;
    }
};

const returnToParam = HttpServerRequest.schemaSearchParams(
    Schema.Struct({
        returnTo: Schema.optional(Schema.String),
    })
).pipe(
    Effect.map(({ returnTo }) => Option.fromUndefinedOr(returnTo)),
    Effect.map(Option.filter(isLocalPath)),
    Effect.option,
    Effect.map(Option.flatten)
);

/**
 * The claims the study reads beyond the subject. `profile` shares a display
 * name and nothing else; tinyburg.app has no picture to give.
 */
const ProfileClaims = Schema.Struct({
    name: Schema.optional(Schema.String),
});

const login = (tinyburg: TinyburgClient["Service"]) =>
    Effect.gen(function* () {
        const cookies = yield* CookiePolicy;
        const returnTo = yield* returnToParam;
        const codeVerifier = randomSecret();
        const state = randomSecret();
        const nonce = randomSecret();

        const { client } = yield* tinyburg.connected;
        const authorizationUrl = yield* client.authorizationUrl({
            redirectUri: tinyburg.redirectUri,
            scopes: SCOPES,
            state: Redacted.make(state),
            nonce: Redacted.make(nonce),
            codeChallenge: yield* sha256(codeVerifier),
        });

        const cookieOptions = {
            maxAge: "10 minutes",
            httpOnly: true,
            path: "/",
            secure: cookies.secure,
            sameSite: "lax",
        } as const;

        return yield* HttpServerResponse.redirect(Redacted.value(authorizationUrl)).pipe(
            HttpServerResponse.setCookies([
                [cookies.name(STATE_COOKIE_NAME), state, cookieOptions],
                [cookies.name(CODE_VERIFIER_COOKIE_NAME), codeVerifier, cookieOptions],
                [cookies.name(NONCE_COOKIE_NAME), nonce, cookieOptions],
                [
                    cookies.name(RETURN_TO_COOKIE_NAME),
                    Option.getOrElse(returnTo, () => HOME_AFTER_LOGIN),
                    cookieOptions,
                ],
            ])
        );
    }).pipe(
        // The provider being unreachable lands here too, and reads the same to
        // the visitor: sign in could not start, try again.
        Effect.tapError((error) => Effect.logWarning("could not start sign in", error)),
        Effect.orElseSucceed(() => HttpServerResponse.redirect("/login?error=start_failed")),
        Effect.satisfiesErrorType<never>()
    );

const expireSpentCookies = (response: HttpServerResponse.HttpServerResponse) =>
    Effect.gen(function* () {
        const cookies = yield* CookiePolicy;

        const expireOptions = {
            httpOnly: true,
            path: "/",
            secure: cookies.secure,
            sameSite: "lax",
        } as const;

        return yield* Effect.succeed(response).pipe(
            Effect.flatMap(HttpServerResponse.expireCookie(cookies.name(STATE_COOKIE_NAME), expireOptions)),
            Effect.flatMap(HttpServerResponse.expireCookie(cookies.name(CODE_VERIFIER_COOKIE_NAME), expireOptions)),
            Effect.flatMap(HttpServerResponse.expireCookie(cookies.name(NONCE_COOKIE_NAME), expireOptions)),
            Effect.flatMap(HttpServerResponse.expireCookie(cookies.name(RETURN_TO_COOKIE_NAME), expireOptions))
        );
    });

/** Ends the session this browser holds, if any, and the grant with it unless it is still needed. */
const endCurrentSession = Effect.gen(function* () {
    const cookies = yield* CookiePolicy;
    const request = yield* HttpServerRequest.HttpServerRequest;

    const sessionToken = Option.fromNullishOr(request.cookies[cookies.name(SESSION_COOKIE_NAME)]);
    if (Option.isNone(sessionToken)) return;

    const tokenHash = yield* sha256(sessionToken.value);
    const ended = yield* SessionsRepository.use((repo) => repo.revokeSessionByTokenHash(tokenHash));
    if (Option.isSome(ended)) yield* TinyburgTowers.use((towers) => towers.releaseGrant(ended.value));
}).pipe(Effect.ignore);

const callback = (tinyburg: TinyburgClient["Service"]) =>
    Effect.gen(function* () {
        // Taken before anything else, so the id token is judged against when
        // the response arrived rather than however long the exchange took.
        const verificationStartedAt = yield* DateTime.now;
        const cookiesPolicy = yield* CookiePolicy;

        const failed = (errorMessage: string) =>
            HttpServerResponse.redirect(`/login?error=${encodeURIComponent(errorMessage)}`).pipe(
                expireSpentCookies,
                Effect.orDie
            );

        // The provider redirects back with either an error or a code
        const maybeUrlParams = yield* HttpServerRequest.schemaSearchParams(
            Schema.Union([
                Schema.Struct({ error: Schema.String, iss: Schema.optional(Schema.String) }),
                Schema.Struct({ code: Schema.String, state: Schema.String, iss: Schema.optional(Schema.String) }),
            ])
        ).pipe(Effect.option);
        if (Option.isNone(maybeUrlParams)) {
            return yield* failed("invalid_oauth_callback");
        }

        // RFC 9207: the provider names itself on the way back, so a response
        // some other issuer minted for this callback is refused outright
        const urlParams = maybeUrlParams.value;
        if (urlParams.iss !== tinyburg.issuer) {
            return yield* failed("invalid_oauth_provider");
        }

        // The visitor cancelled at the provider, or the provider refused
        if ("error" in urlParams) {
            return yield* failed(urlParams.error === "access_denied" ? "oauth_denied" : "invalid_oauth_provider");
        }

        // The state cookie must match the state the provider echoed back
        const maybeCookies = yield* HttpServerRequest.schemaCookies(
            Schema.Struct({
                [cookiesPolicy.name(STATE_COOKIE_NAME)]: Schema.Literal(urlParams.state),
                [cookiesPolicy.name(CODE_VERIFIER_COOKIE_NAME)]: Schema.String,
                [cookiesPolicy.name(NONCE_COOKIE_NAME)]: Schema.String,
            })
        ).pipe(Effect.option);
        if (Option.isNone(maybeCookies)) {
            return yield* failed("invalid_oauth_cookies");
        }

        const cookies = maybeCookies.value;
        const codeVerifierCookie = cookies[cookiesPolicy.name(CODE_VERIFIER_COOKIE_NAME)];
        const nonceCookie = cookies[cookiesPolicy.name(NONCE_COOKIE_NAME)];

        const request = yield* HttpServerRequest.HttpServerRequest;
        const returnTo = Option.fromNullishOr(request.cookies[cookiesPolicy.name(RETURN_TO_COOKIE_NAME)]).pipe(
            Option.filter(isLocalPath),
            Option.getOrElse(() => HOME_AFTER_LOGIN)
        );

        const code = Redacted.make(urlParams.code);
        const maybeExchange = yield* Effect.gen(function* () {
            const { client, verifier } = yield* tinyburg.connected;
            const receipt = yield* client.codeGrant({
                code,
                redirectUri: tinyburg.redirectUri,
                pkceVerifier: Redacted.make(codeVerifierCookie),
            });
            return { tokens: yield* OAuth.tokens(receipt), verifier };
        }).pipe(Effect.option);
        if (Option.isNone(maybeExchange)) {
            return yield* failed("invalid_oauth_token");
        }

        const { tokens, verifier } = maybeExchange.value;
        if (tokens.idToken === undefined) {
            return yield* failed("invalid_oauth_claims");
        }

        const maybeIdentity = yield* verifier
            .verify(tokens.idToken, {
                verificationStartedAt,
                nonce: Redacted.make(nonceCookie),
                accessToken: tokens.accessToken,
                code,
            })
            .pipe(
                Effect.flatMap((verified) =>
                    Effect.map(Schema.decodeEffect(ProfileClaims)(Redacted.value(verified.claims)), (profile) => ({
                        sub: verified.subject,
                        name: profile.name,
                    }))
                ),
                Effect.option
            );
        if (Option.isNone(maybeIdentity)) {
            return yield* failed("invalid_oauth_claims");
        }

        const identity = maybeIdentity.value;
        const sessionToken = randomSecret();
        const tokenHash = yield* sha256(sessionToken);

        const maybeSession = yield* SessionsRepository.use((repo) =>
            repo.createSession({
                sub: identity.sub,
                displayName: Option.fromUndefinedOr(identity.name),
                avatarUrl: Option.none(),
                tokenHash,
            })
        ).pipe(Effect.option);
        if (Option.isNone(maybeSession)) {
            return yield* failed("invalid_oauth_session");
        }

        // The new cookie replaces the old one, so after this nothing could end
        // the session it named, and its grant would be kept for it.
        yield* endCurrentSession;

        /**
         * Only present when the study's registration at tinyburg.app includes
         * `offline_access`. Without one the visitor is signed in but the study
         * cannot act for them, so the dashboard says it cannot reach the
         * provider, which is more useful than failing the whole sign-in.
         */
        yield* Option.match(Option.fromUndefinedOr(tokens.refreshToken), {
            onNone: () =>
                Effect.logWarning("the provider issued no refresh token, so the study cannot read this user's towers"),
            onSome: (refreshToken) =>
                TinyburgTowers.use((towers) =>
                    towers.storeGrant({ tinyburgUserId: identity.sub, refreshToken, scope: SCOPES.join(" ") })
                ).pipe(Effect.catchCause((cause) => Effect.logWarning("could not store the towers grant", cause))),
        });

        return yield* HttpServerResponse.redirect(returnTo).pipe(
            HttpServerResponse.setCookie(cookiesPolicy.name(SESSION_COOKIE_NAME), sessionToken, {
                expires: DateTime.toDateUtc(maybeSession.value.expiresAt),
                httpOnly: true,
                path: "/",
                secure: cookiesPolicy.secure,
                sameSite: "lax",
            }),
            Effect.flatMap(expireSpentCookies),
            Effect.catch(() => failed("invalid_oauth_response"))
        );
    }).pipe(Effect.satisfiesErrorType<never>());

/**
 * Signing out drops the browser session, and the grant with it unless it is
 * still needed.
 *
 * It is for a participant: it keeps the crawl running while they are away, and
 * withdrawing from the study is a separate, explicit act. For anybody else the
 * dashboard was its only use.
 */
const logout = Effect.gen(function* () {
    const cookies = yield* CookiePolicy;
    yield* endCurrentSession;

    return yield* HttpServerResponse.expireCookie(HttpServerResponse.redirect("/"), cookies.name(SESSION_COOKIE_NAME), {
        httpOnly: true,
        path: "/",
        secure: cookies.secure,
        sameSite: "lax",
    }).pipe(Effect.orDie);
}).pipe(Effect.satisfiesErrorType<never>());

export const OAuthRoutesLive = Effect.gen(function* () {
    const tinyburg = yield* TinyburgClient;

    return Layer.mergeAll(
        HttpRouter.add("GET", "/auth/login", login(tinyburg)),
        HttpRouter.add("GET", "/auth/callback", callback(tinyburg)),
        HttpRouter.add("POST", "/logout", logout)
    );
}).pipe(Layer.unwrap);

/** Re-exported so the self-service handlers can read the same session. */
export { maybeCurrentSession };
