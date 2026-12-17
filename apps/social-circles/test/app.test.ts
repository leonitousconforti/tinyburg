import { Effect } from "effect";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlPlay, ssr } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

// @vitest-environment happy-dom
import { assert, describe, it } from "@effect/vitest";
import * as Testing from "@tinyburg/shared-ui/Testing";

import { App } from "../client/App.ts";
import { AppRoute } from "../client/routes.ts";

const session = {
    id: "0b7c6a52-5c0e-4c43-9a0e-2f1c4a1f0f11",
    sub: "5a1f7f0e-0d0c-4a4e-8d3b-6b7f4c1d2e22",
    displayName: "Vera",
    avatarUrl: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    expiresAt: "2026-02-01T00:00:00.000Z",
};

const signedIn = { "GET /self/session": () => Response.json(session) };
const signedOut = { "GET /self/session": () => Testing.failure(401, "Unauthorized") };

const tower = { game: "tinytower", playerId: "AAAA" };
const enrolled = { ...tower, enrolled: true, circleSize: 1, totalFriends: 2, lastCrawledAt: null };

const games = [
    { id: "tinytower", name: "Tiny Tower", readable: true, reason: null },
    { id: "bitcity", name: "Bit City", readable: false, reason: "no save reader" },
];

const provideApp = (url: string, network?: Testing.Network) =>
    Effect.provide(Testing.layer({ routes: AppRoute, url, network }));

const props = (language: "en" | "de" = "en") =>
    Effect.map(Router.props(AppRoute), ({ route }) => ({ route, language }));

const button = (name: string) => HtmlLocator.role("button", { name });
const heading = (name: string) => HtmlLocator.role("heading", { name });

describe("hydration", () => {
    // `ssr` fails when the browser would not adopt what the server rendered.
    for (const path of ["/", "/login?error=access_denied", "/towers", "/privacy", "/nowhere"]) {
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
    it.effect("offers the towers to a signed in visitor", () =>
        Effect.gen(function* () {
            const play = yield* HtmlPlay.make(App, props());
            yield* play.expect(HtmlLocator.role("link", { name: "Your towers →" })).toExist();
        }).pipe(provideApp("/", signedIn))
    );

    it.effect("sends a signed out visitor to login, and back afterwards", () =>
        Effect.gen(function* () {
            const play = yield* HtmlPlay.make(App, props());
            yield* play
                .expect(HtmlLocator.role("link", { name: "Sign in with Tinyburg" }))
                .toHaveAttribute("href", "/auth/login?returnTo=%2Ftowers");
        }).pipe(provideApp("/towers", signedOut))
    );

    it.effect("sends the visitor to login when the session ends while the page is open", () => {
        let open = true;
        const gone = () => Testing.failure(401, "Unauthorized");
        return Effect.gen(function* () {
            const play = yield* HtmlPlay.make(App, props());
            yield* play.expect(heading("Vera's social circles")).toExist();
            open = false;
            yield* play.click("Take part");
            yield* play.expect(HtmlLocator.role("link", { name: "Sign in with Tinyburg" })).toExist();
        }).pipe(
            provideApp("/towers", {
                "GET /self/session": () => (open ? Response.json(session) : gone()),
                "GET /self/towers": () => Response.json([{ ...enrolled, enrolled: false }]),
                "GET /self/games": () => Response.json(games),
                "GET /self/graph": () => Response.json({ nodes: [], edges: [] }),
                "POST /self/towers/tinytower/AAAA/enroll": gone,
            })
        );
    });
});

describe("the towers page", () => {
    it.effect("takes part, then shows the tower in the study", () => {
        let joined = false;
        return Effect.gen(function* () {
            const play = yield* HtmlPlay.make(App, props());
            yield* play.expect(heading("Tiny Tower")).toExist();
            yield* play.expect(Locator.text("Not yet readable: Bit City.", { exact: false })).toExist();
            yield* play.click("Take part");
            yield* play.expect(HtmlLocator.role("status")).toHaveText("You're taking part. Your circle is below.");
            yield* play.expect(button("See my circle")).toExist();
            yield* play.expect(HtmlLocator.role("img", { name: "2 people and 1 connection." })).toExist();
        }).pipe(
            provideApp("/towers", {
                ...signedIn,
                "GET /self/towers": () => Response.json([{ ...enrolled, enrolled: joined }]),
                "GET /self/games": () => Response.json(games),
                "GET /self/graph": () =>
                    Response.json(
                        joined
                            ? {
                                  nodes: [
                                      { ...tower, mine: true },
                                      { ...tower, playerId: "BBBB", mine: false },
                                  ],
                                  edges: [{ game: "tinytower", a: "AAAA", b: "BBBB" }],
                              }
                            : { nodes: [], edges: [] }
                    ),
                "POST /self/towers/tinytower/AAAA/enroll": () => {
                    joined = true;
                    return Response.json({ crawled: true });
                },
            })
        );
    });

    it.effect("shows and hides a circle, and withdraws on the second click", () => {
        let withdrawn = 0;
        return Effect.gen(function* () {
            const play = yield* HtmlPlay.make(App, props());
            yield* play.click("See my circle");
            yield* play.expect(Locator.text("CCCC")).toExist();
            yield* play.click("Hide");
            yield* play.expect(Locator.text("CCCC")).toBeAbsent();

            yield* play.click("Leave and delete my data");
            assert.strictEqual(withdrawn, 0);
            yield* play.click("Really leave and delete?");
            assert.strictEqual(withdrawn, 1);
            yield* play
                .expect(HtmlLocator.role("status"))
                .toHaveText("Removed. 3 records about you were deleted, and you are no longer in the study.");
            yield* play.expect(button("Take part")).toExist();
        }).pipe(
            provideApp("/towers", {
                ...signedIn,
                "GET /self/towers": () => Response.json([{ ...enrolled, enrolled: withdrawn === 0 }]),
                "GET /self/games": () => Response.json(games),
                "GET /self/graph": () => Response.json({ nodes: [], edges: [] }),
                "GET /self/towers/tinytower/AAAA/circle": () =>
                    Response.json({ ...tower, friends: ["CCCC"], totalFriends: 2 }),
                "DELETE /self/towers/tinytower/AAAA": () => {
                    withdrawn = withdrawn + 1;
                    return Response.json({ edgesRemoved: 1, eventsRemoved: 3 });
                },
            })
        );
    });

    it.effect("says so every time a circle cannot be read, until it can", () => {
        let asked = 0;
        return Effect.gen(function* () {
            const play = yield* HtmlPlay.make(App, props());
            for (const times of [1, 2, 3]) {
                yield* play.click("See my circle");
                assert.strictEqual(asked, times);
                yield* play.expect(HtmlLocator.role("alert")).toHaveText("That didn't work. Please try again.");
            }
            yield* play.click("See my circle");
            yield* play.expect(HtmlLocator.role("alert")).toBeAbsent();
            yield* play.expect(Locator.text("CCCC")).toExist();
        }).pipe(
            provideApp("/towers", {
                ...signedIn,
                "GET /self/towers": () => Response.json([enrolled]),
                "GET /self/games": () => Response.json(games),
                "GET /self/graph": () => Response.json({ nodes: [], edges: [] }),
                "GET /self/towers/tinytower/AAAA/circle": () => {
                    asked = asked + 1;
                    return asked > 3
                        ? Response.json({ ...tower, friends: ["CCCC"], totalFriends: 2 })
                        : Testing.failure(404, "NotFound");
                },
            })
        );
    });

    it.effect("says what went wrong", () =>
        Effect.gen(function* () {
            const play = yield* HtmlPlay.make(App, props());
            yield* play.click("See my circle");
            yield* play.expect(HtmlLocator.role("alert")).toHaveText("That didn't work. Please try again.");
            yield* play.expect(button("See my circle")).toBeDisabled(false);
            yield* play.click("Leave and delete my data");
            yield* play.click("Really leave and delete?");
            yield* play
                .expect(HtmlLocator.role("alert"))
                .toHaveText("That tower is not taking part, so there was nothing to remove.");
        }).pipe(
            provideApp("/towers", {
                ...signedIn,
                "GET /self/towers": () => Response.json([enrolled]),
                "GET /self/games": () => Response.json(games),
                "GET /self/graph": () => Response.json({ nodes: [], edges: [] }),
                "GET /self/towers/tinytower/AAAA/circle": () => Testing.failure(404, "NotFound"),
                "DELETE /self/towers/tinytower/AAAA": () => Testing.failure(404, "NotFound"),
            })
        )
    );
});
