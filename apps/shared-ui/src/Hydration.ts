/**
 * The browser half of `ServerRendering`: takes over a page the server rendered.
 *
 * @since 1.0.0
 */

import type { Component, Renderer, Router, View } from "effect/ui";
import type { BrowserHost } from "effect/ui/html";

import { Effect, Layer, Schema as S } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { BrowserRouter, HtmlHydrate } from "effect/ui/html";

import { finishWrites } from "./Requests.ts";

const PageState = S.fromJsonString(S.Record(S.String, S.Any));

const element = (id: string): Effect.Effect<HTMLElement> =>
    Effect.suspend(() => {
        const found = document.getElementById(id);
        return found === null ? Effect.die(`the page has no #${id}`) : Effect.succeed(found);
    });

/**
 * Runs the application in `#root` for as long as the layer is built.
 *
 * It starts from the state and the props the server shipped in `#state`, so it
 * adopts the DOM that is there rather than building the page again.
 *
 * @since 1.0.0
 * @category Layers
 */
export const layer = <Name extends string, Props, Model, Msg, Events, R, V extends View.Elements>(
    app: Component.Members<Name, Props, Model, Msg, Events, R, V, any> & BrowserHost.HtmlRoot<V>
) =>
    Layer.unwrap(
        Effect.gen(function* () {
            const container = yield* element("root");
            const state: Renderer.State = yield* S.decodeEffect(PageState)((yield* element("state")).textContent);
            return HtmlHydrate.hydrate(app, HtmlHydrate.decodeProps(app, state), container, state);
        })
        // The page still looks right when this fails, so the console is the
        // only place to find out.
    ).pipe(Layer.tapCause(Effect.logError));

/**
 * The browser itself, for an application to run in: its router and its network.
 *
 * Out of the box the router writes what a page holds into the browser's
 * history, for Back to show again. In our applications that is the visitor's
 * own data, which would outlive their session, so nothing is written and every
 * visit to a page starts fresh.
 *
 * Requests that change something finish even when the visitor leaves the page
 * that sent them.
 *
 * @since 1.0.0
 * @category Layers
 */
export const browser = (routes: Router.Routes) =>
    Layer.merge(
        BrowserRouter.layer({ routes, restore: false }),
        Layer.effect(HttpClient.HttpClient, Effect.map(HttpClient.HttpClient, finishWrites)).pipe(
            Layer.provide(FetchHttpClient.layer)
        )
    );
