/**
 * Serves an Effect UI application that renders on the server and hydrates in
 * the browser.
 *
 * `vite build` writes the browser half under `dist/client`: the assets, and an
 * `index.html` that names them. The server half needs no build. The Effect
 * server imports the same `App` the browser mounts and renders it into that
 * `index.html`. It keeps the routes it already owns (its api, auth and OIDC
 * endpoints) and mounts this layer last: a GET for a real file under
 * `dist/client` gets the file, and every other GET gets a rendered page.
 *
 * The template is read for each page rather than once when the server starts.
 * In development `vite build --watch` rebuilds beside the running server,
 * which can be up before the first build lands, and every build names its
 * assets by a new content hash.
 *
 * @since 1.0.0
 */

import type { Component, View } from "effect/ui";
import type { BrowserHost, Html } from "effect/ui/html";

import { Context, Effect, FileSystem, Layer, Option, Path, Scope } from "effect";
import { HttpRouter, type HttpServerError, HttpServerRequest, HttpServerResponse, HttpStaticServer } from "effect/http";
import { Router } from "effect/ui";
import { HtmlServer } from "effect/ui/html";

import { type Language, fromAcceptLanguage } from "./Internationalization.ts";

/** Vite's entry html, which the page is rendered into and which is never served as it is. */
const TEMPLATE = "index.html";

const isRouteNotFound = (error: HttpServerError.HttpServerError): boolean => error.reason._tag === "RouteNotFound";

/**
 * A page answers one visitor's one request: it is in their language, and it
 * names assets that the next deploy replaces.
 */
const pageHeaders = { "cache-control": "no-store", vary: "accept-language" };

/**
 * Mounts the application on the router.
 *
 * `app` is the root component, which takes the route and the visitor's
 * language as props. `dist` is the directory `vite build` wrote `client/`
 * into, as a URL ending in `/`.
 *
 * Only queries run during a render, and what they need is provided to this
 * layer. One that is about the visitor has to be `server: false`: the server
 * does not forward their cookies, so it would render everyone as signed out.
 *
 * @since 1.0.0
 * @category Layers
 */
export const layer = <
    Name extends string,
    Model,
    Msg,
    Events,
    R,
    V extends View.Elements,
    Routes extends Router.Routes,
>(options: {
    readonly app: Component.Members<
        Name,
        { readonly route: Routes["Type"]; readonly language: Language },
        Model,
        Msg,
        Events,
        R,
        V,
        any
    > &
        BrowserHost.HtmlRoot<V>;
    readonly routes: Routes;
    readonly dist: URL;
}) =>
    Layer.effectDiscard(
        Effect.gen(function* () {
            const router = yield* HttpRouter.HttpRouter;
            const fileSystem = yield* FileSystem.FileSystem;
            const path = yield* Path.Path;
            const services = Context.omit(Scope.Scope)(
                yield* Effect.context<Exclude<R, Html.Host | Router.Services>>()
            );

            // No index: a directory is never answered from disk, so `/` and
            // every other route are rendered instead of answering a 301 to a
            // trailing slash or the empty template.
            const root = yield* path.fromFileUrl(new URL("client", options.dist));
            const staticFiles = yield* HttpStaticServer.make({ root, index: undefined });
            const templatePath = path.join(root, TEMPLATE);

            // By the file a url names, the way the static server reads it: the
            // template has more spellings than `/index.html`.
            const isTemplate = (url: string): boolean =>
                Option.exists(
                    Option.liftThrowable(decodeURIComponent)(url.split("?", 1)[0] ?? ""),
                    (pathname) => path.resolve(root, `.${pathname}`) === templatePath
                );

            const renderPage = Effect.fnUntraced(function* (request: HttpServerRequest.HttpServerRequest) {
                const resolved = options.routes.resolve(request.url);
                if (Option.isNone(resolved)) return HttpServerResponse.empty({ status: 404 });

                const { invalid, notFound, redirected, route } = resolved.value;
                if (redirected || invalid.length > 0) {
                    return HttpServerResponse.redirect(options.routes.print(route), {
                        // Temporary while a search param was dropped for not
                        // decoding: the same url may decode later.
                        status: invalid.length > 0 ? 302 : 301,
                        headers: pageHeaders,
                    });
                }

                const language = fromAcceptLanguage(request.headers["accept-language"]);
                const template = yield* fileSystem.readFileString(templatePath);
                // `includeProps` ships the language with the page: the browser
                // cannot see which one the server picked.
                const rendered = yield* HtmlServer.renderToHtml(
                    options.app,
                    { route, language },
                    { includeProps: true }
                ).pipe(Effect.provide(Router.static({ routes: options.routes, url: request.url })));
                if (rendered.model === undefined) return yield* Effect.fail("the root component did not render");

                return HttpServerResponse.text(HtmlServer.document(template, rendered), {
                    status: notFound ? 404 : 200,
                    contentType: "text/html; charset=utf-8",
                    headers: pageHeaders,
                });
            });

            const page = (request: HttpServerRequest.HttpServerRequest) =>
                renderPage(request).pipe(
                    Effect.provideContext(services),
                    Effect.catchCause((cause) =>
                        Effect.as(
                            Effect.logError("page could not be rendered", cause),
                            HttpServerResponse.text("This page could not be rendered.", { status: 503 })
                        )
                    )
                );

            yield* router.add(
                "GET",
                "/*",
                HttpServerRequest.HttpServerRequest.use((request) =>
                    isTemplate(request.url)
                        ? page(request)
                        : staticFiles.pipe(
                              Effect.catch((error) =>
                                  isRouteNotFound(error)
                                      ? page(request)
                                      : // Not a file it can serve, for a reason other than
                                        // there being none (a path through a file, a name
                                        // too long): the app's own not-found page answers.
                                        Effect.andThen(Effect.logWarning("static lookup failed", error), page(request))
                              )
                          )
                )
            );
        })
    );
