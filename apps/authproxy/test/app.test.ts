import { Effect } from "effect";
import { HtmlLocator, HtmlPlay, ssr } from "effect/ui/html/testing";

// @vitest-environment happy-dom
import { assert, describe, it } from "@effect/vitest";
import * as Testing from "@tinyburg/shared-ui/Testing";

import { App } from "../client/App.ts";
import { AppRoute } from "../client/routes.ts";
import { props, provideApp, signedIn, signedOut } from "./fixtures.ts";

const link = (name: string) => HtmlLocator.role("link", { name });

describe("hydration", () => {
    // `ssr` fails when the browser would not adopt what the server rendered.
    for (const path of ["/", "/login?error=oauth_denied", "/keys", "/admin?error=x", "/nowhere"]) {
        it.effect(path, () =>
            Effect.gen(function* () {
                const page = yield* ssr(App, props("de"));
                assert.deepStrictEqual(page.adopted, ["/App"]);
                assert.deepStrictEqual(Testing.strayLinks(page.html, AppRoute, "http://localhost"), []);
            }).pipe(provideApp(path))
        );
    }
});

describe("the session", () => {
    it.effect("offers the keys to a signed in visitor", () =>
        Effect.gen(function* () {
            const play = yield* HtmlPlay.make(App, props());
            yield* play.expect(link("Manage your API keys →")).toHaveAttribute("href", "/keys");
        }).pipe(provideApp("/", signedIn))
    );

    const returns = { "/keys": "/keys", "/admin": "/admin", "/admin?error=elevation_failed": "/admin" };
    for (const [url, path] of Object.entries(returns)) {
        it.effect(`sends a signed out visitor from ${url} to login, and back to ${path} afterwards`, () =>
            Effect.gen(function* () {
                const play = yield* HtmlPlay.make(App, props());
                yield* play
                    .expect(link("Sign in with Tinyburg"))
                    .toHaveAttribute("href", `/auth/login?returnTo=${encodeURIComponent(path)}`);
            }).pipe(provideApp(url, signedOut))
        );
    }
});
