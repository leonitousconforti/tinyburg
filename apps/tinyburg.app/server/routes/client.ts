import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";

import * as ServerRendering from "@tinyburg/shared-ui/ServerRendering";

import { App } from "../../client/App.ts";
import { AppRoute } from "../../client/routes.ts";

/**
 * The Effect UI app: built assets from dist/client, and every other GET (the
 * client-side routes, like /towers/@me) rendered on the server and hydrated
 * in the browser.
 */
export const ClientRoutesLive = ServerRendering.layer({
    app: App,
    routes: AppRoute,
    dist: new URL("../../dist/", import.meta.url),
}).pipe(Layer.provide(FetchHttpClient.layer));
