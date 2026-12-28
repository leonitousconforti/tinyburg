import type { HttpClientRequest } from "effect/http";

import { Effect, Latch, Schema as S } from "effect";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

// @vitest-environment happy-dom
import { assert, describe, it } from "@effect/vitest";
import * as Testing from "@tinyburg/shared-ui/Testing";

import { App } from "../client/App.ts";
import { NONE_API_KEY, READONLY_API_KEY } from "../domain/model.ts";
import { props, provideApp, signedIn, signedOut } from "./fixtures.ts";

// Made up, like every key here but the seeded ones.
const botKey = "3f0a1c9e-7b52-4d18-9c6e-0a1b2c3d4e5f";
const siteKey = "8d2e4b6a-1c3f-4e5d-a7b9-f0e1d2c3b4a5";

interface Key {
    readonly id: number;
    readonly key: string;
    readonly revoked: boolean;
    readonly revokedByAdmin: boolean;
    readonly createdAt: string;
    readonly lastUsedAt: string;
    readonly scopes: ReadonlyArray<string>;
    readonly description: string | null;
    readonly ownerSub: string | null;
    readonly rateLimitLimit: number;
    readonly rateLimitWindow: string;
}

const bot: Key = {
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
const site = { ...bot, id: 2, key: siteKey, description: "my site", scopes: ["bitcity"], rateLimitLimit: 99 };
/** Comes with the database. Nobody owns it, and it is not a uuid. */
const seeded = { ...bot, id: 3, key: READONLY_API_KEY, description: null, ownerSub: null };

const node = (name: string) => ({ name, description: `About ${name}`, selfServe: false });
const side = (name: string) => ({ ...node(name), areas: [] });
const catalog = ["tinytower", "bitcity"].map((game) => ({
    ...node(game),
    read: side(`${game}:read`),
    write: side(`${game}:write`),
}));

const listKeys = "GET /self/admin/keys";
const revokeBot = `PUT /self/admin/keys/${botKey}/revoke`;

const base: Testing.Network = { ...signedIn, "GET /self/scopes": () => Response.json(catalog) };

const unauthorized = () => Testing.failure(401, "Unauthorized");
const forbidden = () => Testing.failure(403, "Forbidden");
const broken = () => Testing.failure(500, "InternalServerError");

const Scopes = S.Struct({ scopes: S.Array(S.String) });
const RateLimit = S.Struct({ limit: S.Int, window: S.Int });
const sentAs = <A>(schema: S.Codec<A, unknown>, { body }: HttpClientRequest.HttpClientRequest): A =>
    S.decodeUnknownSync(S.fromJsonString(schema))(
        body._tag === "Uint8Array" ? new TextDecoder().decode(body.body) : ""
    );

/** The keys as the server holds them, what can be done to the first one, and what was. */
const keeping = (...held: ReadonlyArray<Key>) => {
    const done: Array<unknown> = [];
    const [first = bot] = held;
    let keys = held;
    const change = (what: unknown, fields: Partial<Key>) => {
        done.push(what);
        keys = keys.map((each) => (each.key === first.key ? { ...each, ...fields } : each));
        return Response.json({ ...first, ...fields });
    };
    const network: Testing.Network = {
        ...base,
        [listKeys]: () => Response.json(keys),
        [`PATCH /self/admin/keys/${first.key}/scopes`]: (request) => {
            const { scopes } = sentAs(Scopes, request);
            return change({ scopes }, { scopes });
        },
        [`PATCH /self/admin/keys/${first.key}/ratelimit`]: (request) => {
            const { limit, window } = sentAs(RateLimit, request);
            return change({ limit, window }, { rateLimitLimit: limit, rateLimitWindow: `${window}` });
        },
        [`PUT /self/admin/keys/${first.key}/revoke`]: () => change("revoke", { revoked: true, revokedByAdmin: true }),
        [`PUT /self/admin/keys/${first.key}/enable`]: () => change("enable", { revoked: false, revokedByAdmin: false }),
        [`DELETE /self/admin/keys/${first.key}`]: () => {
            done.push("delete");
            keys = keys.filter((each) => each.key !== first.key);
            return new Response(null);
        },
    };
    return { network, done };
};

const open = HtmlPlay.make(App, props());
type Play = Effect.Success<typeof open>;

/** Opens the app with every admin request of one method unanswered for as long as `gate` is closed. */
const openBehind = (gate: Latch.Latch, method: string) =>
    open.pipe(Testing.hold(gate, (request) => request.method === method && request.url.includes("/self/admin/")));

const button = (name: string) => HtmlLocator.role("button", { name });
const status = HtmlLocator.role("status");
const alert = HtmlLocator.role("alert");
const field = (name: string) => HtmlLocator.role("textbox", { name });
const requests = field("Requests");
const seconds = field("per seconds");
const stepUp = HtmlLocator.role("heading", { name: "Step Up" });
const login = HtmlLocator.role("link", { name: "Sign in with Tinyburg" });

/** The row of a key: the element whose first line names it. */
const row = (key: string) =>
    Locator.make(`the row of ${key}`, (root) =>
        Locator.elements(root).filter(
            ({ children = [] }) =>
                children[0]?.children?.some((child) => child.tag === "code" && Locator.textOf(child) === key) === true
        )
    );
const inRow = (key: string, name: string) => button(name).pipe(Locator.inside(row(key)));

const scope = (name: string) =>
    HtmlLocator.role("checkbox").pipe(
        Locator.inside(
            Locator.make(`the line of ${name}`, (root) =>
                Locator.elements(root).filter(
                    (element) => element.tag === "label" && Locator.textOf(element).endsWith(`About ${name}`)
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

/** To the home page and back, stopping there: two navigations at once would never leave. */
const leaveAndComeBack = (play: Play) =>
    Effect.gen(function* () {
        yield* Testing.follow("/");
        yield* play.expect(HtmlLocator.role("heading", { name: "Admin" })).toBeAbsent();
        yield* Testing.follow("/admin");
    });

describe("the admin page", () => {
    it.effect("lists every key, whoever holds it", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play
                .expect(Locator.text("Owner").pipe(Locator.inside(row(botKey))))
                .toHaveText("Owner 5a1f7f0e-0d0c-4a4e-8d3b-6b7f4c1d2e22 · my stats bot · 10 requests / 60s");
            yield* play
                .expect(Locator.text("No owner").pipe(Locator.inside(row(READONLY_API_KEY))))
                .toHaveText("No owner (admin-issued) · 10 requests / 60s");
            yield* play
                .expect(Locator.text("tinytower:read").pipe(Locator.inside(row(botKey))))
                .toHaveAttribute("title", "About tinytower:read");
            yield* play.expect(stepUp).toBeAbsent();
        }).pipe(provideApp("/admin", keeping(bot, seeded).network))
    );

    it.effect("says that it is loading them", () =>
        Effect.gen(function* () {
            const answered = yield* Latch.make();
            const play = yield* openBehind(answered, "GET");
            yield* play.expect(Locator.text("Loading...")).toExist();
            yield* answered.open;
            yield* play.expect(Locator.text("Loading...")).toBeAbsent();
            yield* play.expect(row(botKey)).toExist();
        }).pipe(provideApp("/admin", keeping(bot).network))
    );

    it.effect("says when there are none", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play.expect(Locator.text("No keys exist yet.")).toExist();
        }).pipe(provideApp("/admin", keeping().network))
    );

    it.effect("says when they cannot be loaded", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play.expect(Locator.text("We couldn't load the keys. Please try again.")).toExist();
        }).pipe(provideApp("/admin", { ...base, [listKeys]: broken }))
    );

    it.effect("keeps the keys up when reading them again fails", () => {
        let up = true;
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.expect(row(botKey)).toExist();
            up = false;
            yield* leaveAndComeBack(play);
            yield* play.expect(row(botKey)).toExist();
        }).pipe(provideApp("/admin", { ...base, [listKeys]: () => (up ? Response.json([bot]) : broken()) }));
    });
});

describe("editing a key", () => {
    it.effect("saves its scopes, starting from the ones it holds", () => {
        const { done, network } = keeping(bot, site);
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.click(inRow(botKey, "Scopes"));
            yield* play.expect(scope("tinytower:read")).toBeChecked();

            // A key needs at least one.
            yield* play.click(scope("tinytower:read"));
            yield* play.expect(button("Save scopes")).toBeDisabled();

            // The writes are on offer here, and a selection spans the tabs.
            yield* play.click(scope("tinytower:write"));
            yield* play.click(HtmlLocator.role("tab", { name: "bitcity" }));
            yield* play.click(scope("bitcity:write"));
            yield* play.click("Save scopes");

            assert.deepStrictEqual(done, [{ scopes: ["tinytower:write", "bitcity:write"] }]);
            yield* play.expect(status).toHaveText("Saved.");
            yield* play.expect(button("Save scopes")).toBeAbsent();
            yield* play.expect(Locator.text("bitcity:write").pipe(Locator.inside(row(botKey)))).toExist();
        }).pipe(provideApp("/admin", network));
    });

    it.effect("saves its rate limit once it parses", () => {
        const { done, network } = keeping(bot, site);
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.click(inRow(botKey, "Rate limit"));
            yield* play.expect(requests).toHaveValue("10");
            yield* play.expect(seconds).toHaveValue("60");

            for (const [limit, window] of [
                ["many", "60"],
                ["0", "60"],
                ["10", "-1"],
                ["10", ""],
            ] as const) {
                yield* play.type(requests, limit);
                yield* play.type(seconds, window);
                yield* play.click("Save limit");
                yield* play.expect(alert).toHaveText("Rate limits need positive whole numbers.");
                yield* play.expect(requests).toHaveValue(limit);
            }
            assert.deepStrictEqual(done, []);

            yield* play.type(requests, "25");
            yield* play.type(seconds, "30");
            yield* play.click("Save limit");
            assert.deepStrictEqual(done, [{ limit: 25, window: 30_000 }]);
            yield* play.expect(alert).toBeAbsent();
            yield* play.expect(status).toHaveText("Saved.");
            yield* play.expect(requests).toBeAbsent();
            yield* play.expect(Locator.text("25 requests / 30s").pipe(Locator.inside(row(botKey)))).toExist();
        }).pipe(provideApp("/admin", network));
    });

    it.effect("keeps what was typed when it cannot be saved", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play.click("Rate limit");
            yield* play.type(requests, "25");
            yield* play.click("Save limit");
            yield* play.expect(alert).toHaveText("That didn't work. Please try again.");
            yield* play.expect(requests).toHaveValue("25");
            yield* play.expect(button("Save limit")).toBeDisabled(false);
        }).pipe(
            provideApp("/admin", { ...keeping(bot).network, [`PATCH /self/admin/keys/${botKey}/ratelimit`]: broken })
        )
    );

    it.effect("edits one key at a time, and forgets what was typed on cancel", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play.click(inRow(botKey, "Scopes"));
            yield* play.expect(inRow(botKey, "Save scopes")).toExist();

            yield* play.click(inRow(siteKey, "Rate limit"));
            yield* play.expect(button("Save scopes")).toBeAbsent();
            yield* play.expect(requests).toHaveValue("99");

            yield* play.type(requests, "1");
            yield* play.click("Cancel");
            yield* play.expect(requests).toBeAbsent();
            yield* play.click(inRow(siteKey, "Rate limit"));
            yield* play.expect(requests).toHaveValue("99");

            yield* play.click(inRow(siteKey, "Scopes"));
            yield* play.expect(requests).toBeAbsent();
            yield* play.expect(inRow(siteKey, "Save scopes")).toExist();
        }).pipe(provideApp("/admin", keeping(bot, site).network))
    );
});

describe("acting on a key", () => {
    it.effect("revokes it, and enables it again", () => {
        const { done, network } = keeping(bot);
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.click("Revoke");
            yield* play.expect(status).toHaveText("Saved.");
            yield* play.expect(Locator.text("Revoked")).toHaveText("Revoked by an admin");
            yield* play.click("Re-enable");
            yield* play.expect(Locator.text("Revoked")).toBeAbsent();
            yield* play.expect(button("Revoke")).toExist();
            assert.deepStrictEqual(done, ["revoke", "enable"]);
        }).pipe(provideApp("/admin", network));
    });

    it.effect("revokes one its owner revoked, so that only an admin can enable it", () => {
        const { done, network } = keeping({ ...bot, revoked: true });
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.expect(Locator.text("Revoked")).toHaveText("Revoked");
            yield* play.click(button("Revoke"));
            yield* play.expect(Locator.text("Revoked")).toHaveText("Revoked by an admin");
            yield* play.expect(button("Re-enable")).toExist();
            assert.deepStrictEqual(done, ["revoke"]);
        }).pipe(provideApp("/admin", network));
    });

    it.effect("deletes it on the second click", () => {
        const { done, network } = keeping(bot, site);
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.click(inRow(botKey, "Delete"));
            yield* play.expect(inRow(siteKey, "Delete")).toExist();
            // Arming one row disarms the other.
            yield* play.click(inRow(siteKey, "Delete"));
            yield* play.click(inRow(botKey, "Delete"));
            assert.deepStrictEqual(done, []);

            yield* play.click(inRow(botKey, "Really delete?"));
            assert.deepStrictEqual(done, ["delete"]);
            yield* play.expect(status).toHaveText("Key deleted.");
            yield* play.expect(row(botKey)).toBeAbsent();
            yield* play.expect(inRow(siteKey, "Delete")).toExist();
        }).pipe(provideApp("/admin", network));
    });

    for (const [name, key] of [
        ["none", NONE_API_KEY],
        ["readonly", READONLY_API_KEY],
    ] as const) {
        it.effect(`takes every action on the seeded ${name} key`, () => {
            const { done, network } = keeping({ ...seeded, key }, bot);
            return Effect.gen(function* () {
                const play = yield* open;
                yield* play.click(inRow(key, "Revoke"));
                yield* play.click(inRow(key, "Re-enable"));
                yield* play.click(inRow(key, "Scopes"));
                yield* play.click(scope("tinytower:write"));
                yield* play.click("Save scopes");
                yield* play.click(inRow(key, "Rate limit"));
                yield* play.type(requests, "1");
                yield* play.click("Save limit");
                yield* play.click(inRow(key, "Delete"));
                yield* play.click(inRow(key, "Really delete?"));

                assert.deepStrictEqual(done, [
                    "revoke",
                    "enable",
                    { scopes: ["tinytower:read", "tinytower:write"] },
                    { limit: 1, window: 60_000 },
                    "delete",
                ]);
                yield* play.expect(row(key)).toBeAbsent();
                yield* play.expect(row(botKey)).toExist();
            }).pipe(provideApp("/admin", network));
        });
    }

    it.effect("says when it did not work, until the next action", () => {
        let gone = true;
        const { network } = keeping(bot, site);
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.click(inRow(botKey, "Revoke"));
            yield* play.expect(alert).toHaveText("That didn't work. Please try again.");
            yield* play.expect(inRow(botKey, "Revoke")).toBeDisabled(false);
            gone = false;
            yield* play.click(inRow(botKey, "Revoke"));
            yield* play.expect(alert).toBeAbsent();
            yield* play.expect(status).toHaveText("Saved.");

            yield* play.click(inRow(siteKey, "Revoke"));
            yield* play.expect(status).toBeAbsent();
            yield* play.expect(alert).toHaveText("That didn't work. Please try again.");
        }).pipe(
            provideApp("/admin", {
                ...network,
                [`PUT /self/admin/keys/${siteKey}/revoke`]: () => Testing.failure(404, "NotFound"),
                [revokeBot]: (request) => (gone ? Testing.failure(404, "NotFound") : network[revokeBot](request)),
            })
        );
    });

    it.effect("holds back its row, and every save, while it runs", () =>
        Effect.gen(function* () {
            const answered = yield* Latch.make();
            const play = yield* openBehind(answered, "PUT");
            yield* play.click(inRow(siteKey, "Rate limit"));
            yield* play.click(inRow(botKey, "Revoke"));

            const held = Locator.attr("disabled").pipe(Locator.inside(row(botKey)));
            yield* play.expect(held).toHaveCount(4);
            yield* play.expect(inRow(botKey, "...")).toHaveCount(2);
            for (const name of ["Scopes", "Rate limit", "Revoke", "Delete", "Cancel"]) {
                yield* play.expect(inRow(siteKey, name)).toBeDisabled(false);
            }
            yield* play.expect(inRow(siteKey, "Save limit")).toBeDisabled();

            yield* answered.open;
            yield* play.expect(status).toHaveText("Saved.");
            yield* play.expect(inRow(botKey, "Re-enable")).toBeDisabled(false);
            yield* play.expect(button("...")).toBeAbsent();
        }).pipe(provideApp("/admin", keeping(bot, site).network))
    );
});

describe("the step-up", () => {
    it.effect("is asked for when the keys are refused, as a form the server takes", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play.expect(stepUp).toExist();
            yield* play.expect(alert).toBeAbsent();
            yield* play.expect(HtmlLocator.role("heading", { name: "All Keys" })).toBeAbsent();

            const form = Locator.attr("action", "/auth/elevate");
            yield* play.expect(form).toHaveAttribute("method", "post");
            yield* play.expect(Locator.tag("input").pipe(Locator.inside(form))).toHaveAttributes({
                type: "password",
                name: "password",
                autocomplete: "current-password",
                required: "",
                placeholder: "Admin password",
            });
            yield* play
                .expect(button("Elevate with Tinyburg").pipe(Locator.inside(form)))
                .toHaveAttribute("type", "submit");
        }).pipe(provideApp("/admin", { ...base, [listKeys]: forbidden }))
    );

    it.effect("says when the last one was refused", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play.expect(stepUp).toExist();
            yield* play
                .expect(alert)
                .toHaveText(
                    "Elevation was refused. Check the password, that you approved the tower check, and that your account holds an allowlisted tower."
                );
        }).pipe(provideApp("/admin?error=elevation_failed", { ...base, [listKeys]: forbidden }))
    );

    it.effect("replaces the keys when it runs out, until the session has it again", () => {
        let elevated = true;
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.expect(row(botKey)).toExist();

            elevated = false;
            yield* leaveAndComeBack(play);
            yield* play.expect(stepUp).toExist();
            assert.notInclude(everything(play), botKey);

            elevated = true;
            yield* leaveAndComeBack(play);
            yield* play.expect(row(botKey)).toExist();
            yield* play.expect(stepUp).toBeAbsent();
        }).pipe(provideApp("/admin", { ...base, [listKeys]: () => (elevated ? Response.json([bot]) : forbidden()) }));
    });

    // Reading the keys again need not repeat what the action was told.
    for (const [how, again] of [
        ["refused", forbidden],
        ["broken", broken],
    ] as const) {
        it.effect(`replaces the keys when an action is refused, with the list ${how} after it`, () => {
            let elevated = true;
            return Effect.gen(function* () {
                const play = yield* open;
                yield* play.click("Rate limit");
                elevated = false;
                yield* play.click("Save limit");
                yield* play.expect(stepUp).toExist();
                yield* play.expect(alert).toBeAbsent();
                assert.notInclude(everything(play), botKey);

                yield* leaveAndComeBack(play);
                yield* play.expect(stepUp).toExist();
                assert.notInclude(everything(play), botKey);
            }).pipe(
                provideApp("/admin", {
                    ...base,
                    [listKeys]: () => (elevated ? Response.json([bot]) : again()),
                    [`PATCH /self/admin/keys/${botKey}/ratelimit`]: forbidden,
                })
            );
        });
    }

    it.effect("replaces the keys before they are read again", () =>
        Effect.gen(function* () {
            const answered = yield* Latch.make(true);
            const play = yield* openBehind(answered, "GET");
            yield* play.expect(row(botKey)).toExist();
            yield* answered.close;
            yield* play.click("Revoke");
            yield* play.expect(stepUp).toExist();
            assert.notInclude(everything(play), botKey);
        }).pipe(provideApp("/admin", { ...keeping(bot).network, [revokeBot]: forbidden }))
    );
});

describe("a session that ended somewhere else", () => {
    it.effect("leads to login when the keys are asked for", () => {
        let ended = false;
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.expect(login).toHaveAttribute("href", "/auth/login?returnTo=%2Fadmin");
        }).pipe(
            provideApp("/admin", {
                ...base,
                "GET /self/session": (request) => (ended ? signedOut : signedIn)["GET /self/session"](request),
                [listKeys]: () => {
                    ended = true;
                    return unauthorized();
                },
            })
        );
    });

    it.effect("leads to login when an action is tried", () => {
        let ended = false;
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.expect(row(botKey)).toExist();
            ended = true;
            yield* play.click("Revoke");
            yield* play.expect(login).toHaveAttribute("href", "/auth/login?returnTo=%2Fadmin");
        }).pipe(
            provideApp("/admin", {
                ...base,
                "GET /self/session": (request) => (ended ? signedOut : signedIn)["GET /self/session"](request),
                [listKeys]: () => (ended ? unauthorized() : Response.json([bot])),
                [revokeBot]: unauthorized,
            })
        );
    });
});
