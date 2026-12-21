import { Effect, FileSystem, Layer, Path } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";

import { NodeHttpServer } from "@effect/platform-node";
import { assert, describe, it } from "@effect/vitest";
import * as ServerRendering from "@tinyburg/shared-ui/ServerRendering";
import * as Testing from "@tinyburg/shared-ui/Testing";

import { App } from "../client/App.ts";
import { AppRoute } from "../client/routes.ts";

const template = `<html><head></head><body><div id="root"><!--app-html--></div></body></html>`;

/** The app served from a build that holds the template and one asset, next to an api of its own. */
const serve = Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dist = yield* fileSystem.makeTempDirectoryScoped();
    yield* fileSystem.makeDirectory(path.join(dist, "client/assets"), { recursive: true });
    yield* fileSystem.writeFileString(path.join(dist, "client/index.html"), template);
    yield* fileSystem.writeFileString(path.join(dist, "client/assets/index-abc.js"), "asset");

    const pages = ServerRendering.layer({
        app: App,
        routes: AppRoute,
        dist: yield* path.toFileUrl(dist + path.sep),
    }).pipe(Layer.provide(Testing.layer({ routes: AppRoute, url: "/" })));
    const api = HttpRouter.add("GET", "/v1/ping", HttpServerResponse.text("pong"));
    const { dispose, handler } = HttpRouter.toWebHandler(
        Layer.merge(pages, api).pipe(Layer.provideMerge(NodeHttpServer.layerHttpServices)),
        { disableLogger: true }
    );
    yield* Effect.addFinalizer(() => Effect.promise(dispose));
    return (url: string, language = "en") =>
        Effect.gen(function* () {
            const request = new Request(`http://localhost${url}`, { headers: { "accept-language": language } });
            const response = yield* Effect.promise(() => handler(request));
            return {
                status: response.status,
                headers: response.headers,
                body: yield* Effect.promise(() => response.text()),
            };
        });
}).pipe(Effect.provide(NodeHttpServer.layerHttpServices));

describe("the server", () => {
    it.effect("renders a page into the built template, in the visitor's language", () =>
        Effect.gen(function* () {
            const get = yield* serve;
            const page = yield* get("/about", "de-AT,de;q=0.9");
            assert.strictEqual(page.status, 200);
            assert.include(page.body, `lang="de"`);
            assert.notInclude(page.body, "<!--app-html-->");
            assert.strictEqual(page.headers.get("cache-control"), "no-store");
            assert.strictEqual(page.headers.get("vary"), "accept-language");
        })
    );

    it.effect("leaves files and the api's routes alone", () =>
        Effect.gen(function* () {
            const get = yield* serve;
            assert.strictEqual((yield* get("/assets/index-abc.js")).body, "asset");
            assert.strictEqual((yield* get("/v1/ping")).body, "pong");
        })
    );

    it.effect("answers what does not exist with the not-found page", () =>
        Effect.gen(function* () {
            const get = yield* serve;
            for (const url of ["/nowhere", "/assets/index-old.js"]) {
                const page = yield* get(url);
                assert.strictEqual(page.status, 404);
                assert.include(page.body, "Page Not Found | Tinyburg");
            }
        })
    );

    it.effect("never serves the template as it is", () =>
        Effect.gen(function* () {
            const get = yield* serve;
            for (const url of ["/index.html", "/index.html?x", "/%69ndex.html", "//index.html", "/index.html/"]) {
                const page = yield* get(url);
                assert.include([301, 404], page.status, url);
                assert.notInclude(page.body, "<!--app-html-->", url);
            }
        })
    );
});
