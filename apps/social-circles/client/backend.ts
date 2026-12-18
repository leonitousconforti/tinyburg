import { Context, Effect, Layer } from "effect";
import { HttpApiClient, HttpApiClientError } from "effect/http-api";
import { Query, UiHttpApi } from "effect/ui";

import { SelfServiceApi } from "../shared/api.ts";

/**
 * The derived client for the cookie-session api. Requests are same-origin, so
 * the session cookie rides along on its own and the app never handles a token.
 */
export class Self extends Context.Service<Self, HttpApiClient.ForApi<typeof SelfServiceApi>>()(
    "@tinyburg/social-circles/client/Self"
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
export class GetSession extends Query.Service<GetSession>()("social-circles/GetSession", {
    ...UiHttpApi.schemas({ api: SelfServiceApi, group: "SelfServiceGroup", endpoint: "session" }),
    staleTime: "Infinity",
    server: false,
}) {
    static readonly layer = this.toLayer(
        Effect.map(Self, (self) => () => HttpApiClientError.wrap(self.SelfServiceGroup.session()))
    );
}
