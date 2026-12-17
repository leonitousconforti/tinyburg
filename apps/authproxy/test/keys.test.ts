import type { HttpClientRequest } from "effect/http";

import { Effect, Option, Schema as S } from "effect";
import { HttpApiError } from "effect/http-api";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

// @vitest-environment happy-dom
import { assert, describe, it, vi } from "@effect/vitest";
import * as Testing from "@tinyburg/shared-ui/Testing";

import { App } from "../client/App.ts";
import { DeleteKey, EnableKey, KeysPageNoDeps, RevokeKey, RotateKey } from "../client/pages/keys.ts";
import { ApiKey } from "../domain/model.ts";
import { props, provideApp, signedIn } from "./fixtures.ts";

// Made up, like every key here.
const botKey = "3f0b1c52-7a41-4d0e-9b6a-1c2d3e4f5a60";
const siteKey = "84d2e6f7-1b3c-4e5d-8f90-a1b2c3d4e5f6";
const freshKey = "c7a95b10-2d4e-4f6a-a8b3-0f1e2d3c4b5a";
const rotatedKey = "e1b64d27-9c3f-4a58-b0d7-5a6b7c8d9e0f";

const bot = {
    id: 1,
    key: botKey,
    revoked: false,
    revokedByAdmin: false,
    createdAt: "2026-01-01T12:00:00.000Z",
    lastUsedAt: "2026-01-02T12:00:00.000Z",
    scopes: ["tinytower:read"],
    description: "my stats bot",
    ownerSub: "5a1f7f0e-0d0c-4a4e-8d3b-6b7f4c1d2e22",
    rateLimitLimit: 10,
    rateLimitWindow: "60000",
};
const site = { ...bot, id: 2, key: siteKey, description: "my site", scopes: ["tinytower:gone"] };

const node = (name: string, selfServe: boolean) => ({ name, description: `About ${name}`, selfServe });
const side = (name: string, selfServe: boolean) => ({ ...node(name, selfServe), areas: [] });
const catalog = ["tinytower", "bitcity"].map((game) => ({
    ...node(game, false),
    read: side(`${game}:read`, true),
    write: side(`${game}:write`, false),
}));

const base: Testing.Network = { ...signedIn, "GET /self/scopes": () => Response.json(catalog) };

type Key = typeof bot;
type Answer = (request: HttpClientRequest.HttpClientRequest) => Response;

/** The visitor's keys as the server holds them, and everything that can be done to them. */
const keeping = (...held: ReadonlyArray<Key>) => {
    let keys = held;
    const change = (key: string, fields: Partial<Key>): Answer => {
        return () => {
            keys = keys.map((each) => (each.key === key ? { ...each, ...fields } : each));
            return Response.json({ ...keys[0], ...fields });
        };
    };
    const network: Testing.Network = {
        ...base,
        "GET /self/keys": () => Response.json(keys),
        "POST /self/keys": (request) => {
            const { description, scopes } = sentKey(request);
            const created = { ...bot, id: 3, key: freshKey, description: description ?? "", scopes: [...scopes] };
            keys = [created, ...keys];
            return Response.json(created);
        },
        [`POST /self/keys/${botKey}/rotate`]: change(botKey, { key: rotatedKey }),
        [`PUT /self/keys/${botKey}/revoke`]: change(botKey, { revoked: true }),
        [`PUT /self/keys/${botKey}/enable`]: change(botKey, { revoked: false }),
        [`DELETE /self/keys/${botKey}`]: () => {
            keys = keys.filter((each) => each.key !== botKey);
            return new Response(null);
        },
    };
    return network;
};

const SentKey = S.fromJsonString(S.Struct({ scopes: S.Array(S.String), description: S.NullOr(S.String) }));
const sentKey = ({ body }: HttpClientRequest.HttpClientRequest) =>
    S.decodeUnknownSync(SentKey)(body._tag === "Uint8Array" ? new TextDecoder().decode(body.body) : "");

const unauthorized = () => Testing.failure(401, "Unauthorized");
const broken = () => Testing.failure(500, "InternalServerError");

const open = HtmlPlay.make(App, props());
type Play = Effect.Success<typeof open>;

const button = (name: string) => HtmlLocator.role("button", { name });
const status = HtmlLocator.role("status");
const alert = HtmlLocator.role("alert");
const description = Locator.attr("placeholder", "Optional description, e.g. my tower stats bot");

const masked = (key: string) => Locator.text(`${key.slice(0, 8)}-····-····-····-············`);

/** The row of a key, by what its owner called it. */
const row = (called: string) =>
    Locator.make(`the row of "${called}"`, (root) =>
        Locator.elements(root).filter(
            (element) =>
                element.children?.some((child) => child.tag === "p" && Locator.textOf(child) === called) === true
        )
    );
const inRow = (called: string, name: string) => button(name).pipe(Locator.inside(row(called)));

const scope = (name: string) =>
    HtmlLocator.role("checkbox").pipe(
        Locator.inside(
            Locator.make(`the line of ${name}`, (root) =>
                Locator.elements(root).filter(
                    (element) => element.tag === "label" && Locator.textOf(element).includes(`About ${name}`)
                )
            )
        )
    );

/** Everything the page says: its text, its attributes, and what its fields hold. */
const everything = ({ root }: Play): string =>
    Locator.elements(root.container)
        .flatMap(({ attrs, props }) => [...Object.values(attrs ?? {}), ...Object.values(props ?? {}).map(String)])
        .concat(root.text())
        .join("\n");

const leaveAndComeBack = (play: Play) =>
    Effect.gen(function* () {
        yield* Testing.follow("/");
        yield* play.expect(HtmlLocator.role("heading", { name: "Tinyburg Authproxy" })).toExist();
        yield* Testing.follow("/keys");
    });

describe("the keys page", () => {
    it.effect("lists the visitor's keys, masked, with what their scopes mean", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play.expect(HtmlLocator.role("heading", { name: "Vera's API keys" })).toExist();
            yield* play.expect(masked(botKey)).toExist();
            yield* play.expect(Locator.text("my stats bot")).toExist();
            yield* play
                .expect(Locator.text("Last used").pipe(Locator.inside(row("my stats bot"))))
                .toHaveText("Created January 1, 2026 · Last used January 2, 2026 · 10 requests / 60s");
            yield* play.expect(Locator.text("tinytower:read")).toHaveAttribute("title", "About tinytower:read");
            // The catalog no longer lists this one.
            yield* play.expect(Locator.text("tinytower:gone")).toHaveAttribute("title", "tinytower:gone");
            yield* play.expect(Locator.text("Revoked")).toHaveCount(1);
            assert.notInclude(everything(play), botKey);
            assert.notInclude(everything(play), siteKey);
        }).pipe(provideApp("/keys", keeping(bot, { ...site, revoked: true })))
    );

    it.effect("says so when there are none", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play.expect(Locator.text("No keys yet. Create one and start calling the proxy.")).toExist();
            yield* play.expect(button("+ New key")).toBeDisabled(false);
        }).pipe(provideApp("/keys", keeping()))
    );

    it.effect("offers no new key to a visitor who holds as many as they may", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play.expect(button("+ New key")).toBeDisabled();
            yield* play.expect(button("+ New key")).toHaveAttribute("title", "Each account may hold at most 5 keys");
        }).pipe(provideApp("/keys", keeping(...[1, 2, 3, 4, 5].map((id) => ({ ...bot, id })))))
    );

    it.effect("says so when the keys cannot be loaded, and tries again on the next visit", () => {
        let up = false;
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.expect(Locator.text("We couldn't load your keys. Please try again.")).toExist();
            up = true;
            yield* leaveAndComeBack(play);
            yield* play.expect(masked(botKey)).toExist();
        }).pipe(provideApp("/keys", { ...base, "GET /self/keys": () => (up ? Response.json([bot]) : broken()) }));
    });

    it.effect("keeps showing the keys when they cannot be fetched again", () => {
        let up = true;
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.expect(masked(botKey)).toExist();
            up = false;
            yield* leaveAndComeBack(play);
            yield* play.expect(masked(botKey)).toExist();
        }).pipe(provideApp("/keys", { ...base, "GET /self/keys": () => (up ? Response.json([bot]) : broken()) }));
    });
});

describe("creating a key", () => {
    it.effect("shows the new key in full, until the next look at it", () => {
        let sent: unknown;
        const network = keeping(site);
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.click("+ New key");
            yield* play.expect(button("Create key")).toBeDisabled();
            yield* play.type(description, "  my stats bot ");
            yield* play.change(scope("tinytower:read"), { checked: true });
            yield* play.click("bitcity");
            yield* play.change(scope("bitcity:read"), { checked: true });
            yield* play.click("Create key");

            assert.deepStrictEqual(sent, {
                scopes: ["tinytower:read", "bitcity:read"],
                description: "my stats bot",
            });
            yield* play.expect(status).toHaveText("Key created. It works immediately.");
            yield* play.expect(Locator.text(freshKey)).toExist();
            yield* play.expect(masked(siteKey)).toExist();

            // The form is closed, and empty when it is opened again.
            yield* play.click("+ New key");
            yield* play.expect(description).toHaveValue("");
            yield* play.expect(button("Create key")).toBeDisabled();

            yield* leaveAndComeBack(play);
            yield* play.expect(masked(freshKey)).toExist();
            assert.notInclude(everything(play), freshKey);
        }).pipe(
            provideApp("/keys", {
                ...network,
                "POST /self/keys": (request) => {
                    sent = sentKey(request);
                    return network["POST /self/keys"](request);
                },
            })
        );
    });

    it.effect("sends no description when none was typed", () => {
        let sent: unknown;
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.click("+ New key");
            yield* play.type(description, "   ");
            yield* play.change(scope("tinytower:read"), { checked: true });
            yield* play.click("Create key");
            assert.deepStrictEqual(sent, { scopes: ["tinytower:read"], description: null });
        }).pipe(
            provideApp("/keys", {
                ...keeping(),
                "POST /self/keys": (request) => {
                    sent = sentKey(request);
                    return Response.json(bot);
                },
            })
        );
    });

    it.effect("offers only the scopes a visitor may grant themselves", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play.click("+ New key");
            yield* play.expect(scope("tinytower:read")).toBeDisabled(false);
            yield* play.expect(scope("tinytower:write")).toBeDisabled();
        }).pipe(provideApp("/keys", keeping()))
    );

    const refusals = {
        "refuses it": {
            answer: () => Testing.failure(400, "BadRequest"),
            says: "That request was refused. Keys need at least one scope, and each account may hold at most 5 keys.",
        },
        fails: { answer: broken, says: "That didn't work. Please try again." },
    };
    for (const [when, { answer, says }] of Object.entries(refusals)) {
        it.effect(`leaves the form as typed when the server ${when}`, () =>
            Effect.gen(function* () {
                const play = yield* open;
                yield* play.click("+ New key");
                yield* play.type(description, "my stats bot");
                yield* play.change(scope("tinytower:read"), { checked: true });
                yield* play.click("Create key");
                yield* play.expect(alert).toHaveText(says);
                yield* play.expect(description).toHaveValue("my stats bot");
                yield* play.expect(scope("tinytower:read")).toBeChecked();
                yield* play.expect(button("Create key")).toBeDisabled(false);

                yield* play.click("Cancel");
                yield* play.expect(description).toBeAbsent();
            }).pipe(provideApp("/keys", { ...keeping(), "POST /self/keys": answer }))
        );
    }
});

describe("rotating a key", () => {
    it.effect("shows the new key in full, until the next look at it", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play.click(inRow("my stats bot", "Rotate"));
            yield* play
                .expect(status)
                .toHaveText("Key rotated. The old key stopped working the moment the new one was minted.");
            yield* play.expect(Locator.text(rotatedKey)).toExist();
            yield* play.expect(masked(botKey)).toBeAbsent();
            yield* play.expect(masked(siteKey)).toExist();

            yield* leaveAndComeBack(play);
            yield* play.expect(masked(rotatedKey)).toExist();
            assert.notInclude(everything(play), rotatedKey);
        }).pipe(provideApp("/keys", keeping(bot, site)))
    );

    it.effect("leaves in full the key that was created just before", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play.click("+ New key");
            yield* play.type(description, "my site");
            yield* play.change(scope("tinytower:read"), { checked: true });
            yield* play.click("Create key");
            yield* play.click(inRow("my stats bot", "Rotate"));
            yield* play.expect(Locator.text(rotatedKey)).toExist();
            yield* play.expect(Locator.text(freshKey)).toExist();
        }).pipe(provideApp("/keys", keeping(bot)))
    );
});

describe("revoking a key", () => {
    it.effect("says it is revoked, and then that it is back", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play.click("Revoke");
            yield* play.expect(status).toHaveText("Key revoked. Requests with it now fail.");
            yield* play.expect(Locator.text("Revoked")).toExist();
            yield* play.click("Re-enable");
            yield* play.expect(status).toHaveText("Key re-enabled.");
            yield* play.expect(Locator.text("Revoked")).toBeAbsent();
        }).pipe(provideApp("/keys", keeping(bot)))
    );

    it.effect("says what the server made of the key, whatever was asked", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play.click("Revoke");
            yield* play.expect(status).toHaveText("Key re-enabled.");
        }).pipe(
            provideApp("/keys", {
                ...keeping(bot),
                [`PUT /self/keys/${botKey}/revoke`]: () => Response.json(bot),
            })
        )
    );
});

describe("a key an admin revoked", () => {
    const revokedByAdmin = { revoked: true, revokedByAdmin: true };
    const buttons = HtmlLocator.role("button").pipe(Locator.inside(row("my stats bot")));

    it.effect("says so, and can only be copied", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play
                .expect(Locator.text("Revoked").pipe(Locator.inside(row("my stats bot"))))
                .toHaveText("Revoked by an admin");
            yield* play.expect(buttons).toHaveCount(1);
            yield* play.expect(buttons).toHaveText("Copy");

            // The owner's own revoke is still theirs to undo.
            yield* play.expect(Locator.text("Revoked").pipe(Locator.inside(row("my site")))).toHaveText("Revoked");
            for (const name of ["Rotate", "Re-enable", "Delete"]) {
                yield* play.expect(inRow("my site", name)).toBeDisabled(false);
            }
        }).pipe(provideApp("/keys", keeping({ ...bot, ...revokedByAdmin }, { ...site, revoked: true })))
    );

    it.effect("counts towards as many as its owner may hold", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play.expect(button("+ New key")).toBeDisabled();
        }).pipe(provideApp("/keys", keeping(...[1, 2, 3, 4, 5].map((id) => ({ ...bot, ...revokedByAdmin, id })))))
    );

    const refused = {
        Rotate: `POST /self/keys/${botKey}/rotate`,
        "Re-enable": `PUT /self/keys/${botKey}/enable`,
        Delete: `DELETE /self/keys/${botKey}`,
    };
    for (const [name, route] of Object.entries(refused)) {
        it.effect(`shows up when "${name}" is refused because of it`, () => {
            let held = { ...bot, revoked: true };
            return Effect.gen(function* () {
                const play = yield* open;
                yield* play.expect(button(name)).toExist();
                held = { ...bot, ...revokedByAdmin };
                yield* play.click(button(name));
                if (name === "Delete") yield* play.click("Really delete?");
                yield* play.expect(alert).toHaveText("That didn't work. Please try again.");
                yield* play.expect(Locator.text("Revoked")).toHaveText("Revoked by an admin");
                yield* play.expect(buttons).toHaveCount(1);
            }).pipe(
                provideApp("/keys", {
                    ...base,
                    "GET /self/keys": () => Response.json([held]),
                    [route]: () => Testing.failure(403, "Forbidden"),
                })
            );
        });
    }
});

describe("deleting a key", () => {
    it.effect("takes two clicks on the same key", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play.click(inRow("my stats bot", "Delete"));
            // Arming another disarms this one.
            yield* play.click(inRow("my site", "Delete"));
            yield* play.expect(inRow("my site", "Really delete?")).toExist();
            yield* play.click(inRow("my stats bot", "Delete"));
            yield* play.expect(inRow("my site", "Delete")).toExist();
            yield* play.expect(status).toBeAbsent();

            yield* play.click(inRow("my stats bot", "Really delete?"));
            yield* play.expect(status).toHaveText("Key deleted.");
            yield* play.expect(masked(botKey)).toBeAbsent();
            yield* play.expect(masked(siteKey)).toExist();
        }).pipe(provideApp("/keys", keeping(bot, site)))
    );

    for (const action of ["Rotate", "Revoke", "+ New key"]) {
        it.effect(`is called off by "${action}"`, () =>
            Effect.gen(function* () {
                const play = yield* open;
                yield* play.click("Delete");
                yield* play.expect(button("Really delete?")).toExist();
                yield* play.click(button(action));
                yield* play.expect(button("Really delete?")).toBeAbsent();
                yield* play.expect(button("Delete")).toExist();
            }).pipe(provideApp("/keys", keeping(bot)))
        );
    }
});

describe("copying a key", () => {
    // One test, because every test here shares the one clipboard.
    it.effect("copies all of it, shows none of it, and says when the browser refuses", () =>
        Effect.gen(function* () {
            const copied: Array<string> = [];
            const writeText = yield* Effect.acquireRelease(
                Effect.sync(() => vi.spyOn(navigator.clipboard, "writeText")),
                (spy) => Effect.sync(() => spy.mockRestore())
            );
            const play = yield* open;
            yield* play.click("Delete");

            writeText.mockRejectedValueOnce(new DOMException("no", "NotAllowedError"));
            yield* play.click("Copy");
            yield* play.expect(alert).toHaveText("We couldn't reach your clipboard. Please try again.");
            yield* play.expect(status).toBeAbsent();

            writeText.mockImplementationOnce((text) => {
                copied.push(text);
                return Promise.resolve();
            });
            yield* play.click("Copy");
            yield* play.expect(status).toHaveText("Copied to your clipboard.");
            assert.deepStrictEqual(copied, [botKey]);
            assert.notInclude(everything(play), botKey);
            // Copying does nothing to the key, so a delete stays armed.
            yield* play.expect(button("Really delete?")).toExist();
        }).pipe(provideApp("/keys", keeping(bot)))
    );
});

describe("an action that fails", () => {
    it.effect("says so until the next one starts", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play.click(button("Rotate"));
            yield* play.expect(alert).toHaveText("That didn't work. Please try again.");
            yield* play.expect(masked(botKey)).toExist();
            yield* play.click("Revoke");
            yield* play.expect(alert).toBeAbsent();
            yield* play.expect(status).toHaveText("Key revoked. Requests with it now fail.");
        }).pipe(
            provideApp("/keys", {
                ...keeping(bot),
                [`POST /self/keys/${botKey}/rotate`]: () => Testing.failure(404, "NotFound"),
            })
        )
    );
});

describe("while a request is under way", () => {
    const page = () => HtmlScene.start(KeysPageNoDeps, { language: "en", displayName: Option.none() });
    const keys = S.decodeUnknownSync(S.toCodecJson(S.Array(ApiKey.json)))([bot, { ...site, revoked: true }]);
    const scene = () => page().loaded("keys", keys).loaded("scopes", catalog);

    /** What the buttons of a row say, in order. Only those that say "..." cannot be clicked. */
    const expectRow = (s: ReturnType<typeof page>, called: string, labels: ReadonlyArray<string>) => {
        const buttons = HtmlLocator.role("button").pipe(Locator.inside(row(called)));
        s.expect(buttons).toHaveCount(labels.length);
        labels.forEach((label, index) => {
            const nth = Locator.make(`button ${index} of "${called}"`, (root) =>
                buttons.all(root).slice(index, index + 1)
            );
            s.expect(nth)
                .toHaveText(label)
                .expect(nth)
                .toBeDisabled(label === "...");
        });
    };
    const idleBot = ["Copy", "Rotate", "Revoke", "Delete"];
    const idleSite = ["Copy", "Rotate", "Re-enable", "Delete"];
    const busy = ["Copy", "...", "...", "..."];

    it("shows that the keys are loading", () => {
        page()
            .expect(HtmlLocator.role("heading", { name: "Your API keys" }))
            .toExist()
            .expect(Locator.text("Loading your keys..."))
            .toExist();
    });

    it("says so on the row it is about, and nowhere else", () => {
        const s = scene().click(inRow("my stats bot", "Rotate"));
        expectRow(s, "my stats bot", busy);
        expectRow(s, "my site", idleSite);
        s.fail(RotateKey, new HttpApiError.NotFound());
        expectRow(s, "my stats bot", idleBot);

        s.click(inRow("my stats bot", "Revoke"));
        expectRow(s, "my stats bot", busy);
        s.fail(RevokeKey, new HttpApiError.NotFound());

        s.click(inRow("my site", "Re-enable"));
        expectRow(s, "my site", busy);
        expectRow(s, "my stats bot", idleBot);
        s.fail(EnableKey, new HttpApiError.NotFound());

        s.click(inRow("my site", "Delete")).click(inRow("my site", "Really delete?"));
        expectRow(s, "my site", busy);
        s.fail(DeleteKey, new HttpApiError.NotFound());
        expectRow(s, "my site", idleSite);
    });

    it("holds the buttons of the create form, and no row", () => {
        const s = scene()
            .click("+ New key")
            .change(scope("tinytower:read"), { checked: true })
            .click("Create key")
            .expect(button("..."))
            .toBeDisabled()
            .expect(button("Cancel"))
            .toBeDisabled();
        expectRow(s, "my stats bot", idleBot);
    });
});

describe("a session that ended somewhere else", () => {
    const toLogin = (play: Play) =>
        play
            .expect(HtmlLocator.role("link", { name: "Sign in with Tinyburg" }))
            .toHaveAttribute("href", "/auth/login?returnTo=%2Fkeys");

    /** `network`, until the session is found to have ended when `route` is asked for. */
    const endingAt = (route: string, network: Testing.Network): Testing.Network => {
        let ended = false;
        return {
            ...network,
            "GET /self/session": (request) => (ended ? unauthorized() : signedIn["GET /self/session"](request)),
            [route]: () => {
                ended = true;
                return unauthorized();
            },
        };
    };

    it.effect("sends the visitor to login when the keys are asked for", () =>
        Effect.gen(function* () {
            yield* toLogin(yield* open);
        }).pipe(provideApp("/keys", endingAt("GET /self/keys", base)))
    );

    it.effect("sends the visitor to login when the keys held are asked for again", () => {
        let ended = false;
        const until = (answer: Answer): Answer => {
            return (request) => (ended ? unauthorized() : answer(request));
        };
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.expect(masked(botKey)).toExist();
            ended = true;
            yield* leaveAndComeBack(play);
            yield* toLogin(play);
        }).pipe(
            provideApp("/keys", {
                ...base,
                "GET /self/session": until(signedIn["GET /self/session"]),
                "GET /self/keys": until(() => Response.json([bot])),
            })
        );
    });

    it.effect("sends the visitor to login when they create a key", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play.click("+ New key");
            yield* play.change(scope("tinytower:read"), { checked: true });
            yield* play.click("Create key");
            yield* toLogin(play);
        }).pipe(provideApp("/keys", endingAt("POST /self/keys", keeping(bot))))
    );

    const actions = {
        Rotate: `POST /self/keys/${botKey}/rotate`,
        Revoke: `PUT /self/keys/${botKey}/revoke`,
        Delete: `DELETE /self/keys/${botKey}`,
    };
    for (const [name, route] of Object.entries(actions)) {
        it.effect(`sends the visitor to login on "${name}"`, () =>
            Effect.gen(function* () {
                const play = yield* open;
                yield* play.click(button(name));
                if (name === "Delete") yield* play.click("Really delete?");
                yield* toLogin(play);
            }).pipe(provideApp("/keys", endingAt(route, keeping(bot))))
        );
    }
});
