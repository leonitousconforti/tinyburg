import { Context, Effect, Layer } from "effect";
import { HttpApiClient, HttpApiClientError } from "effect/http-api";
import { Query, UiHttpApi } from "effect/ui";

import {
    type ScopeCatalogBranch,
    type ScopeCatalogGame,
    type ScopeCatalogNode,
    type ScopeCatalogSide,
    SelfServiceApi,
} from "../shared/api.ts";

/**
 * The derived client for the cookie-session self-service api. Requests are
 * same-origin, so the session cookie rides along on its own.
 */
export class Self extends Context.Service<Self, HttpApiClient.ForApi<typeof SelfServiceApi>>()(
    "@tinyburg/authproxy/client/Self"
) {
    static readonly layer = Layer.effect(Self, HttpApiClient.make(SelfServiceApi));
}

/**
 * Who this browser is signed in as, if anyone. The app holds nothing: the
 * cookie is the whole of its authentication, and it cannot read it.
 *
 * Asked by the browser alone. The server renders every visitor the same page
 * and does not forward their cookie, so it could only answer "nobody".
 */
export class GetSession extends Query.Service<GetSession>()("authproxy/GetSession", {
    ...UiHttpApi.schemas({ api: SelfServiceApi, group: "SelfServiceGroup", endpoint: "session" }),
    staleTime: "Infinity",
    server: false,
}) {
    static readonly layer = this.toLayer(
        Effect.map(Self, (self) => () => HttpApiClientError.wrap(self.SelfServiceGroup.session()))
    );
}

/**
 * The scopes as the proxy offers them, straight from the catalog endpoint:
 * one entry per game, with its `:read` and `:write` scopes, the area scopes on
 * each side, and the endpoint scopes under those. The dashboard holds no list
 * of its own: what it shows is what the server read off the game endpoints, so
 * a scope cannot be offered here that is not enforced there.
 */
export type CatalogGame = typeof ScopeCatalogGame.Type;
export type CatalogSide = typeof ScopeCatalogSide.Type;
export type CatalogBranch = typeof ScopeCatalogBranch.Type;
export type CatalogNode = typeof ScopeCatalogNode.Type;

/**
 * Which scopes the server hands out, and what each one means. Asked for once:
 * both gated pages read it, and it changes only with a deploy.
 */
export class GetScopes extends UiHttpApi.QueryService<GetScopes>()("authproxy/GetScopes", {
    api: SelfServiceApi,
    client: Self,
    group: "ScopesGroup",
    endpoint: "catalog",
    staleTime: "Infinity",
}) {}
