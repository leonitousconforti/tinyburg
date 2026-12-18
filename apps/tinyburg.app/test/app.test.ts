import { Effect, Schema as S } from "effect";
import { HttpApiError } from "effect/http-api";
import { HtmlLocator, HtmlPlay, ssr } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";

// @vitest-environment happy-dom
import { assert, describe, it } from "@effect/vitest";
import * as Testing from "@tinyburg/shared-ui/Testing";
import * as SyncItemType from "@tinyburg/tinytower-sdk/SyncItemType";

import { App, AppMessage, AppNoDeps } from "../client/App.ts";
import { messagesFor } from "../client/messages/index.ts";
import { AppRoute } from "../client/routes.ts";
import { User } from "../domain/models.ts";
import { props, provideApp, signedIn, signedOut, user } from "./fixtures.ts";

const link = (name: string) => HtmlLocator.role("link", { name });

const stats = {
    "GET /v1/treasury/stats": () => Response.json({ activeTraders: 1234, settledTrades: 5, itemsMoved: 6 }),
};

const offer = {
    id: "offer-1",
    mechanism: "gift",
    game: "tinytower",
    gives: { _tag: "GiftItem", itemType: SyncItemType.SyncItemType.Gift, item: "x" },
    wants: { _tag: "GiftItem", itemType: SyncItemType.SyncItemType.Gift, item: "y" },
    createdAt: "2026-01-01T00:00:00.000Z",
    expiresAt: "2026-02-01T00:00:00.000Z",
};

describe("hydration", () => {
    // `ssr` fails when the browser would not adopt what the server rendered.
    const paths = [
        "/",
        "/about",
        "/login?error=oauth_denied",
        "/privacy",
        "/terms",
        "/sponsors",
        "/developers",
        "/developers/apps",
        "/towers/@me",
        "/towers/@link/tinytower",
        "/account?link=connected",
        "/trades",
        "/trades/abc",
        "/bitizens",
        "/costumes",
        "/nowhere",
    ];
    for (const path of paths) {
        it.effect(path, () =>
            Effect.gen(function* () {
                const page = yield* ssr(App, props("de"));
                assert.strictEqual(page.adopted[0], "/App");
                assert.deepStrictEqual(Testing.strayLinks(page.html, AppRoute, "https://tinyburg.app"), []);
            }).pipe(provideApp(path))
        );
    }
});

describe("the session", () => {
    for (const path of ["/towers/@me", "/towers/@link/tinytower", "/developers/apps", "/account", "/trades/abc"]) {
        it.effect(`sends a signed out visitor from ${path} to login, and back afterwards`, () =>
            Effect.gen(function* () {
                const play = yield* HtmlPlay.make(App, props());
                yield* play
                    .expect(link("Continue with Google"))
                    .toHaveAttribute("href", `/auth/google/login?returnTo=${encodeURIComponent(path)}`);
            }).pipe(provideApp(path, signedOut))
        );
    }

    it.effect("sends the visitor to login when the session ended while a page was open", () => {
        let open = true;
        return Effect.gen(function* () {
            const play = yield* HtmlPlay.make(App, props());
            yield* play.expect(link("Continue with Google")).toExist();
        }).pipe(
            provideApp("/towers/@me", {
                "GET /auth/session": () => (open ? Response.json(user) : Testing.failure(401, "Unauthorized")),
                "GET /v1/tinytower/accounts": () => {
                    open = false;
                    return Testing.denied(401);
                },
            })
        );
    });
});

describe("view transitions", () => {
    const start = (route: AppRoute) => Story.start(AppNoDeps, { route, language: "en" }).keepPending("session");
    const go = (route: AppRoute) => AppMessage.ChangedRoute({ route });
    const signIn = AppMessage.FoundSignedIn({ user: S.decodeSync(User.json)(user) });

    it("say which way a navigation goes", () => {
        start(AppRoute.Home())
            .send(go(AppRoute.Login()))
            .expectViewTransition(["forward"])
            .send(go(AppRoute.About()))
            .expectViewTransition(["sibling"])
            .send(go(AppRoute.Home()))
            .expectViewTransition(["backward"]);
    });

    it("skip a link to the page that is already open", () => {
        start(AppRoute.Home()).send(go(AppRoute.Home())).expectNoViewTransition();
    });

    it("leave the way to login to the login page", () => {
        Story.start(AppNoDeps, { route: AppRoute.Home(), language: "en" })
            .loadFailed("session", new HttpApiError.Unauthorized())
            .send(go(AppRoute.TowerMe()))
            .expectNoViewTransition();
    });

    it("reveal a gated page when the session answer lands, and nothing else", () => {
        start(AppRoute.TowerMe()).send(signIn).expectViewTransition(["reveal"]).send(signIn).expectNoViewTransition();
        start(AppRoute.Home()).send(signIn).expectNoViewTransition();
    });
});

describe("the login page", () => {
    const { problems: said } = messagesFor("en").login;
    const problems = {
        oauth_denied: ["status", said.denied],
        invalid_oauth_intent: ["alert", said.expired],
        server_error: ["alert", said.failed],
    } as const;
    for (const [error, [role, text]] of Object.entries(problems)) {
        it.effect(`says how the last try went after ${error}`, () =>
            Effect.gen(function* () {
                const play = yield* HtmlPlay.make(App, props());
                yield* play.expect(HtmlLocator.role(role)).toHaveText(text);
            }).pipe(provideApp(`/login?error=${error}`, signedOut))
        );
    }
});

describe("the public pages", () => {
    it.effect("show the treasury's counters on the front page", () =>
        Effect.gen(function* () {
            const play = yield* HtmlPlay.make(App, props());
            yield* play.expect(Locator.text("1.2K")).toExist();
        }).pipe(provideApp("/", { ...signedOut, ...stats }))
    );

    it.effect("leave the counters out when the treasury does not answer", () =>
        Effect.gen(function* () {
            const play = yield* HtmlPlay.make(App, props());
            yield* play.expect(Locator.text("Active Traders")).toBeAbsent();
        }).pipe(
            provideApp("/", {
                ...signedOut,
                "GET /v1/treasury/stats": () => Testing.failure(500, "InternalServerError"),
            })
        )
    );

    it.effect("list on each market page the offers that belong there", () =>
        Effect.gen(function* () {
            const play = yield* HtmlPlay.make(App, props());
            yield* play.expect(Locator.attr("href", `/trades/${offer.id}`)).toExist();
            yield* Testing.follow("/costumes");
            yield* play.expect(Locator.attr("href", `/trades/${offer.id}`)).toBeAbsent();
        }).pipe(
            provideApp("/bitizens", {
                ...signedOut,
                ...stats,
                "GET /v1/treasury/offers": () => Response.json([offer]),
            })
        )
    );
});

describe("my towers", () => {
    it.effect("lists the linked towers", () =>
        Effect.gen(function* () {
            const play = yield* HtmlPlay.make(App, props());
            yield* play.expect(HtmlLocator.role("heading", { name: "Vera" })).toExist();
            yield* play.expect(Locator.text("AAAA")).toExist();
            yield* play.expect(link("TinyTower Classic")).toHaveAttribute("href", "/towers/@link/tinytowerclassic");
        }).pipe(
            provideApp("/towers/@me", {
                ...signedIn,
                "GET /v1/tinytower/accounts": () =>
                    Response.json([{ playerId: "AAAA", createdAt: "2026-01-01T00:00:00.000Z" }]),
            })
        )
    );
});
