import { Clock, Context, Effect, Layer, Option, Schema as S, SynchronizedRef } from "effect";
import { HttpClient, HttpClientError, HttpClientRequest, HttpClientResponse } from "effect/http";
import { HttpApiClient, HttpApiClientError } from "effect/http-api";
import { Query, UiHttpApi } from "effect/ui";

import type { User } from "../domain/models.ts";

import { finishWrites } from "@tinyburg/shared-ui/Requests";
import { Api as TinyburgApi } from "@tinyburg/tinyburg-sdk/Sdk";
import { Api as TreasuryApi } from "@tinyburg/treasury-sdk/Sdk";

import { AuthApi } from "../shared/auth.ts";

/**
 * The derived tinyburg api client. Requests are same-origin
 * so the session cookie rides along on its own, and the server accepts it in
 * place of a bearer token, for the scopes it grants the first party.
 */
export class Api extends Context.Service<Api, HttpApiClient.ForApi<typeof TinyburgApi>>()(
    "@tinyburg/tinyburg.app/client/Api"
) {
    static readonly layer = Layer.effect(Api, HttpApiClient.make(TinyburgApi));
}

/**
 * The derived client for the cookie-session api: who this browser is signed in
 * as, everywhere else it is signed in, and the providers it signs in through.
 */
export class Auth extends Context.Service<Auth, HttpApiClient.ForApi<typeof AuthApi>>()(
    "@tinyburg/tinyburg.app/client/Auth"
) {
    static readonly layer = Layer.effect(Auth, HttpApiClient.make(AuthApi));
}

/**
 * What `/auth/token` answers with. The response also carries `token_type`
 * (always `Bearer`) and `scope`; neither changes what this tab does with the
 * token, so neither is decoded.
 */
const TokenResponse = S.Struct({ access_token: S.String, expires_in: S.Finite });

interface HeldToken {
    readonly value: string;
    /** Epoch milliseconds, already pulled in by the margin below. */
    readonly renewAt: number;
}

/** Renewed this long before the server says it lapses, so no request carries a token in its final seconds. */
const RENEW_MARGIN_SECONDS = 30;

interface FirstPartyToken {
    readonly usable: (
        refused: Option.Option<string>
    ) => Effect.Effect<Option.Option<string>, HttpClientError.HttpClientError>;
}

/**
 * The browser's access token for the Tinyburg api. The session cookie is not
 * a token, so tinyburg.app's `/auth/token` mints a short-lived JWT for it
 * (same-origin only, cookie required). The token lives in this closure and
 * nowhere else: never in storage, gone with the tab.
 *
 * `usable` answers with the held token while it is good and otherwise mints
 * one. Passing the token an api just refused forces a fresh one, unless
 * another request already replaced it. The ref serializes minting, so the
 * requests a page fires together share a single trip to `/auth/token`.
 * `None` means the server says this browser has no session.
 */
const makeFirstPartyToken = (http: HttpClient.HttpClient): Effect.Effect<FirstPartyToken> =>
    Effect.gen(function* () {
        const held = yield* SynchronizedRef.make(Option.none<HeldToken>());

        const mint = Effect.gen(function* () {
            const response = yield* http.get("/auth/token");
            if (response.status === 401) return Option.none<HeldToken>();
            yield* HttpClientResponse.filterStatusOk(response);
            const body = yield* HttpClientResponse.schemaBodyJson(TokenResponse)(response).pipe(
                Effect.catchTag("SchemaError", (cause) =>
                    Effect.fail(
                        new HttpClientError.HttpClientError({
                            reason: new HttpClientError.DecodeError({ request: response.request, response, cause }),
                        })
                    )
                )
            );
            const now = yield* Clock.currentTimeMillis;
            const lifetime = Math.max(0, body.expires_in - RENEW_MARGIN_SECONDS);
            return Option.some<HeldToken>({ value: body.access_token, renewAt: now + lifetime * 1000 });
        });

        const usable = (refused: Option.Option<string>) =>
            SynchronizedRef.modifyEffect(held, (token) =>
                Effect.gen(function* () {
                    const now = yield* Clock.currentTimeMillis;
                    const keep = Option.filter(
                        token,
                        (current) => current.renewAt > now && !Option.contains(refused, current.value)
                    );
                    const next = Option.isSome(keep) ? keep : yield* mint;
                    return [Option.map(next, (current) => current.value), next] as const;
                })
            );

        return { usable };
    });

/**
 * Sends every request with the first-party bearer token. A `401` on a request
 * that carried one means the api stopped accepting it before this tab
 * expected (a key rotation, a clock disagreement), so it is retried once with
 * a fresh token. A browser with no session sends the request bare and lets
 * the api's own `401` answer for it.
 */
const withFirstPartyToken = (http: HttpClient.HttpClient, token: FirstPartyToken): HttpClient.HttpClient => {
    const send = (request: HttpClientRequest.HttpClientRequest, bearer: Option.Option<string>) =>
        http.execute(
            Option.match(bearer, {
                onNone: () => request,
                onSome: (value) => HttpClientRequest.bearerToken(request, value),
            })
        );

    return HttpClient.transform(http, (_unauthenticated, request) =>
        Effect.gen(function* () {
            const bearer = yield* token.usable(Option.none());
            const response = yield* send(request, bearer);
            if (response.status !== 401 || Option.isNone(bearer)) return response;
            return yield* send(request, yield* token.usable(bearer));
        })
    );
};

/**
 * The derived treasury client. Requests go to this same origin, whose
 * `/v1/treasury/*` proxy forwards them, `Authorization` included, to the
 * treasury service. Only the trade endpoints carry a token: the public
 * stats are read by signed out visitors too, and asking `/auth/token` on
 * their behalf would only ever be refused.
 */
export class Treasury extends Context.Service<Treasury>()("@tinyburg/tinyburg.app/client/Treasury", {
    make: Effect.gen(function* () {
        const http = yield* HttpClient.HttpClient;
        const token = yield* makeFirstPartyToken(http);
        return {
            TreasuryGroup: yield* HttpApiClient.group(TreasuryApi, {
                group: "TreasuryGroup",
                // The token has to be fetched before the request itself is sent,
                // so leaving in between must not stop a write either.
                httpClient: finishWrites(withFirstPartyToken(http, token)),
            }),
            TreasuryPublicGroup: yield* HttpApiClient.group(TreasuryApi, {
                group: "TreasuryPublicGroup",
                httpClient: http,
            }),
        };
    }),
}) {
    static readonly layer = Layer.effect(Treasury, Treasury.make);
}

/** The signed-in user, as the session endpoint serves them. */
export type SessionUser = typeof User.json.Type;

/**
 * Who this browser is signed in as, if anyone. The app holds nothing: the
 * cookie is the whole of its authentication, and it cannot read it.
 *
 * Asked by the browser alone. The server renders every visitor the same page
 * and does not forward their cookie, so it could only answer "nobody".
 */
export class GetSession extends Query.Service<GetSession>()("tinyburg/GetSession", {
    ...UiHttpApi.schemas({ api: AuthApi, group: "AuthGroup", endpoint: "session" }),
    staleTime: "Infinity",
    server: false,
}) {
    static readonly layer = this.toLayer(
        Effect.map(Auth, (auth) => () => HttpApiClientError.wrap(auth.AuthGroup.session()))
    );
}

/** The visitor's linked towers: what My Towers lists, and what a trade is made from. */
export class GetLinkedTowers extends UiHttpApi.QueryService<GetLinkedTowers>()("tinyburg/GetLinkedTowers", {
    api: TinyburgApi,
    client: Api,
    group: "TinyTowerAccountsGroup",
    endpoint: "ListAccounts",
    staleTime: 0,
}) {}
