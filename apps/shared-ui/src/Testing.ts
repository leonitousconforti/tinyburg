/**
 * What a test of one of our applications provides in place of a browser: its
 * router, and answers from the network.
 *
 * @since 1.0.0
 */

import type { Route } from "effect/ui";

import { Effect, type Latch, Layer, Option, flow } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { Router } from "effect/ui";
import { TestHost } from "effect/ui/testing";

import { finishWrites } from "./Requests.ts";

/**
 * Answers for same-origin requests, by method and path (`"GET /self/session"`).
 *
 * Each is a function, so a test can answer differently as it goes.
 *
 * @since 1.0.0
 * @category Models
 */
export type Network = Readonly<Record<string, (request: HttpClientRequest.HttpClientRequest) => Response>>;

/** A request nothing answers is a defect, which names the answer the test left out. */
const answering = (network: Network): HttpClient.HttpClient =>
    HttpClient.make((request, url) => {
        const route = `${request.method} ${url.pathname}`;
        const answer = network[route];
        return answer === undefined
            ? Effect.die(`the test has no answer for "${route}"`)
            : Effect.sync(() => HttpClientResponse.fromWeb(request, answer(request)));
    }).pipe(
        // Outside a browser a relative url has no base to resolve against. A
        // client that sends a request twice passes it through here twice.
        HttpClient.mapRequestInput((request) =>
            request.url.startsWith("/") ? HttpClientRequest.prependUrl(request, "http://localhost") : request
        ),
        finishWrites
    );

const silent: HttpClient.HttpClient = HttpClient.make(() => Effect.never);

/**
 * Everything an application runs on, opened at `url`.
 *
 * Without a `network` no request is ever answered, which is how a page looks
 * before anything has arrived: the server's render, and its hydration.
 *
 * Pass a `Router.memoryHistory` as `history` to see where the application went,
 * full page loads included.
 *
 * @since 1.0.0
 * @category Layers
 */
export const layer = (options: {
    readonly routes: Route.AnyUnion;
    readonly url: string;
    readonly network?: Network | undefined;
    readonly history?: Router.History | undefined;
}) =>
    Layer.merge(
        Router.memory({
            routes: options.routes,
            history: options.history ?? Router.memoryHistory(options.url),
            restore: false,
        }),
        Layer.succeed(HttpClient.HttpClient, options.network === undefined ? silent : answering(options.network))
    ).pipe(Layer.provideMerge(TestHost.layer()));

/**
 * Opens the application with some of its requests unanswered for as long as
 * `gate` is closed.
 *
 * @since 1.0.0
 * @category Network
 */
export const hold =
    (gate: Latch.Latch, held: (request: HttpClientRequest.HttpClientRequest) => boolean) =>
    <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, E, R | HttpClient.HttpClient> =>
        Effect.updateService(
            self,
            HttpClient.HttpClient,
            flow(
                HttpClient.transform((answer, request) =>
                    held(request) ? Effect.andThen(gate.await, answer) : answer
                ),
                finishWrites
            )
        );

/**
 * Goes where a link to `href` goes. The router of a test has no document, so it
 * never hears a click on one.
 *
 * @since 1.0.0
 * @category Navigation
 */
export const follow = (href: string): Effect.Effect<void, never, Router.Router> =>
    Router.Router.use((router) => Effect.asVoid(router.navigate(href)));

/**
 * The links of a page at `origin` that the router would answer with the
 * application's own not-found page, rather than leave to the browser.
 *
 * @since 1.0.0
 * @category Navigation
 */
export const strayLinks = (html: string, routes: Router.Routes, origin: string): ReadonlyArray<string> =>
    Array.from(new DOMParser().parseFromString(html, "text/html").querySelectorAll("a[href]:not([rel~=external])"))
        .map((link) => new URL(link.getAttribute("href") ?? "", origin))
        .filter((url) => url.origin === origin)
        .filter((url) => Option.exists(routes.resolve(url.pathname + url.search), ({ notFound }) => notFound))
        .map((url) => url.pathname);

/**
 * One of the api's declared errors, such as `Unauthorized`, as it answers it.
 *
 * @since 1.0.0
 * @category Responses
 */
export const failure = (status: number, tag: string): Response => Response.json({ _tag: tag }, { status });

/**
 * A refusal from an endpoint guarded by `OAuthScope.RequireAccess`, which
 * answers with the status alone and no body.
 *
 * @since 1.0.0
 * @category Responses
 */
export const denied = (status: 401 | 403): Response => new Response(null, { status });
