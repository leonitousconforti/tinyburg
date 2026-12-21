import type { HttpClientRequest } from "effect/http";

import { Effect, Schema as S } from "effect";
import { TestClock } from "effect/testing";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

// @vitest-environment happy-dom
import { assert, describe, it } from "@effect/vitest";
import * as Testing from "@tinyburg/shared-ui/Testing";
import { TradeDetail } from "@tinyburg/treasury-sdk/Sdk";

import { App } from "../client/App.ts";
import { CancelTrade, TradeDetailPageNoDeps } from "../client/pages/tradeDetail.ts";
import { ProposeTrade, TradesPageNoDeps } from "../client/pages/trades.ts";
import { accessToken, props, provideApp, signedIn } from "./fixtures.ts";

const gift = (item: string) => ({ _tag: "GiftItem", itemType: "Play", item });
const splice = (...items: ReadonlyArray<object>) => ({ _tag: "SpliceItems", items });

const trade = {
    id: "trade-1",
    mechanism: "gift",
    game: "tinytower",
    state: "proposed",
    proposerPlayerId: "AAAA",
    counterpartyPlayerId: "ZZZZ",
    gives: gift("bit:given"),
    wants: gift("bit:wanted"),
    role: "proposer",
    createdAt: "2026-01-01T12:00:00.000Z",
    expiresAt: "2026-02-01T12:00:00.000Z",
};

const decoded = S.decodeUnknownSync(S.toCodecJson(TradeDetail))({ trade, legs: [], ledger: [] });

const grant = { connected: true, connectUrl: "https://treasury.example/auth/connect" };
const inventory = {
    playerId: "AAAA",
    bitizens: ["a bitizen with a long encoding", "another"],
    costumes: ["Pirate"],
    pets: ["Corgi"],
    coins: 1200,
    bux: 7,
};
const linked = (...playerIds: ReadonlyArray<string>) =>
    Response.json(playerIds.map((playerId) => ({ playerId, createdAt: "2026-01-01T12:00:00.000Z" })));

const network: Testing.Network = {
    ...signedIn,
    ...accessToken,
    "GET /v1/tinytower/accounts": () => linked("AAAA", "BBBB"),
    "GET /v1/treasury/grant": () => Response.json(grant),
    "GET /v1/treasury/trades": () => Response.json([]),
    "GET /v1/treasury/inventory/AAAA": () => Response.json(inventory),
};

const decodeBody = S.decodeUnknownSync(S.fromJsonString(S.Unknown));
const bodyOf = ({ body }: HttpClientRequest.HttpClientRequest): unknown =>
    body._tag === "Uint8Array" ? decodeBody(new TextDecoder().decode(body.body)) : undefined;

const open = HtmlPlay.make(App, props());

/** The list's page alone, with none of its data there yet. */
const bareTradesPage = Effect.map(
    HtmlScene.make(TradesPageNoDeps, { language: "en", connected: undefined, error: undefined }),
    (scene) => scene.keepPending("grant").keepPending("trades").keepPending("towers")
);

const button = (name: string) => HtmlLocator.role("button", { name });
const textbox = HtmlLocator.role("textbox");
const status = HtmlLocator.role("status");
const containing = (text: string) => Locator.text(text, { exact: false });

/**
 * The first `locator` after the form's label `label`. The labels hold a hint as
 * well, so they name nothing exactly, and both sides offer the same kinds.
 */
const under = (label: string, locator: Locator.Locator) =>
    Locator.make(`${locator.description} under "${label}"`, (root) => {
        const all = Locator.elements(root);
        const found = new Set(locator.all(root));
        const start = all.findIndex((node) => node.tag === "span" && Locator.textOf(node) === label);
        return all.filter((node, index) => index > start && found.has(node)).slice(0, 1);
    });

const give = under("You give", textbox);
const want = under("You want", textbox);
const theirCode = under("Their friend code", textbox);
const yourCode = under("Your friend code", textbox);
const towers = HtmlLocator.role("group", { name: "Your friend code" });
const tower = (playerId: string) => button(playerId).pipe(Locator.inside(towers));
const hours = under("Offer expires after (hours)", Locator.tag("input"));

describe("the trades page", () => {
    it.effect("says that it is loading", () =>
        Effect.gen(function* () {
            const scene = yield* bareTradesPage;
            scene.expect(Locator.text("Loading...")).toExist();
        })
    );

    it.effect("lists the trades, and leads to each", () =>
        Effect.gen(function* () {
            const play = yield* open;
            const directed = Locator.attr("href", "/trades/trade-1");
            const offer = Locator.attr("href", "/trades/trade-2");
            yield* play.expect(containing("AAAA ⇄ ZZZZ").pipe(Locator.inside(directed))).toExist();
            yield* play
                .expect(containing("Gives: bit:given · Wants: bit:wanted").pipe(Locator.inside(directed)))
                .toExist();
            yield* play.expect(Locator.text("Settled").pipe(Locator.inside(offer))).toExist();
            yield* play.expect(containing("AAAA ⇄ open offer").pipe(Locator.inside(offer))).toExist();
            yield* play.expect(containing("Gives: 5 Bux, Costume · Wants: Pet").pipe(Locator.inside(offer))).toExist();
        }).pipe(
            provideApp("/trades", {
                ...network,
                "GET /v1/treasury/trades": () =>
                    Response.json([
                        trade,
                        {
                            ...trade,
                            id: "trade-2",
                            mechanism: "splice",
                            state: "settled",
                            counterpartyPlayerId: undefined,
                            gives: splice({ kind: "bux", amount: 5 }, { kind: "costume", item: "Pirate" }),
                            wants: splice({ kind: "pet", item: "Corgi" }),
                        },
                    ]),
            })
        )
    );

    it.effect("says that there are no trades yet", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play.expect(Locator.text("No trades yet. Propose the first one!")).toExist();
            yield* play.expect(HtmlLocator.role("link", { name: "Connect" })).toBeAbsent();
            yield* play.expect(status).toBeAbsent();
        }).pipe(provideApp("/trades", network))
    );

    it.effect("says when the trades do not load, and still takes a proposal", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play.expect(Locator.text("Could not load. Try again in a moment.")).toExist();
            yield* play.expect(HtmlLocator.role("link", { name: "Connect" })).toBeAbsent();
            yield* play.click("New Trade");
            yield* play.expect(yourCode).toExist();
        }).pipe(
            provideApp("/trades", {
                ...network,
                "GET /v1/tinytower/accounts": () => Testing.failure(500, "InternalServerError"),
                "GET /v1/treasury/grant": () => Testing.failure(500, "InternalServerError"),
                "GET /v1/treasury/trades": () => Testing.failure(500, "InternalServerError"),
            })
        )
    );

    it.effect("leads to the treasury's connect flow until it is connected", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play
                .expect(HtmlLocator.role("link", { name: "Connect" }))
                .toHaveAttribute("href", "https://treasury.example/auth/connect");
        }).pipe(
            provideApp("/trades", {
                ...network,
                "GET /v1/treasury/grant": () => Response.json({ ...grant, connected: false }),
            })
        )
    );

    const connected = "The treasury is connected to your towers.";
    const connectFailed = "Connecting the treasury did not finish. Try again.";
    for (const [search, outcome] of [
        ["connected=1", connected],
        ["error=access_denied", connectFailed],
        ["connected=1&error=access_denied", connectFailed],
    ] as const) {
        it.effect(`says how the connect flow went after ?${search}`, () =>
            Effect.gen(function* () {
                const play = yield* open;
                yield* play.expect(status).toHaveText(outcome);
                yield* play.click("New Trade");
                yield* play.expect(status).toBeAbsent();
            }).pipe(provideApp(`/trades?${search}`, network))
        );
    }

    for (const read of [
        "GET /v1/treasury/trades",
        "GET /v1/treasury/grant",
        "GET /v1/treasury/inventory/AAAA",
        "GET /v1/tinytower/accounts",
    ]) {
        it.effect(`leaves when ${read} says the session is over`, () => {
            const history = Router.memoryHistory("/trades");
            return Effect.gen(function* () {
                const play = yield* open;
                yield* play.click("New Trade");
                if (read.includes("inventory")) yield* play.click(tower("AAAA"));
                assert.deepStrictEqual(history.loaded(), ["/"]);
            }).pipe(provideApp("/trades", { ...network, [read]: () => Testing.denied(401) }, history));
        });
    }
});

describe("proposing a trade", () => {
    it.effect("offers what the picked tower holds, then shows the new trade", () => {
        let proposed: unknown;
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.click("New Trade");
            yield* play.click(tower("AAAA"));
            yield* play.expect(Locator.text("2 tradable items in this tower:")).toExist();
            yield* play.click(button("a bitizen with a l…"));
            yield* play.expect(give).toHaveValue("bit:a bitizen with a long encoding");
            yield* play.type(want, "bit:wanted");
            yield* play.type(theirCode, " zzzz ");
            yield* play.type(hours, "500");
            yield* play.click("Propose Trade");

            assert.deepStrictEqual(proposed, {
                mechanism: "gift",
                game: "tinytower",
                proposerPlayerId: "AAAA",
                counterpartyPlayerId: "ZZZZ",
                gives: gift("bit:a bitizen with a long encoding"),
                wants: gift("bit:wanted"),
                ttlHours: 168,
            });
            yield* play.expect(status).toHaveText("Trade proposed!");
            yield* play.expect(Locator.attr("href", "/trades/trade-1")).toExist();

            // The panel is closed, and opens on an empty form.
            yield* play.click("New Trade");
            yield* play.expect(give).toHaveValue("");
            yield* play.expect(want).toHaveValue("");
            yield* play.expect(theirCode).toHaveValue("");
            yield* play.expect(hours).toHaveValue("24");
            yield* play.expect(containing("tradable items")).toBeAbsent();
        }).pipe(
            provideApp("/trades", {
                ...network,
                "GET /v1/treasury/trades": () => Response.json(proposed === undefined ? [] : [trade]),
                "POST /v1/treasury/trades": (request) => {
                    proposed = bodyOf(request);
                    return Response.json(trade);
                },
            })
        );
    });

    it.effect("has no label that clicks a button", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play.click("New Trade");
            yield* play.expect(tower("AAAA")).toExist();
            yield* play.expect(Locator.tag("button").pipe(Locator.inside(Locator.tag("label")))).toBeAbsent();
        }).pipe(provideApp("/trades", network))
    );

    it.effect("takes a friend code typed by hand, and makes an open offer without theirs", () => {
        let proposed: unknown;
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.click("New Trade");
            yield* play.expect(Locator.text("Type the friend code of one of your linked towers.")).toExist();
            yield* play.type(yourCode, "aaaa");
            yield* play.type(give, "bit:given");
            yield* play.type(want, "bit:wanted");
            yield* play.click("Propose Trade");
            assert.deepStrictEqual(proposed, {
                mechanism: "gift",
                game: "tinytower",
                proposerPlayerId: "AAAA",
                counterpartyPlayerId: null,
                gives: gift("bit:given"),
                wants: gift("bit:wanted"),
                ttlHours: 24,
            });
        }).pipe(
            provideApp("/trades", {
                ...network,
                "GET /v1/tinytower/accounts": () => linked(),
                "POST /v1/treasury/trades": (request) => {
                    proposed = bodyOf(request);
                    return Response.json(trade);
                },
            })
        );
    });

    it.effect("splices what a gift cannot carry", () => {
        let proposed: unknown;
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.click("New Trade");
            yield* play.click(tower("AAAA"));
            yield* play.click("Save splice");
            yield* play.click(under("You give", button("Pet")));
            yield* play.expect(button("Corgi")).toExist();
            yield* play.click(under("You give", button("Costume")));
            yield* play.expect(Locator.text("1 tradable item in this tower:")).toExist();
            yield* play.click("Pirate");
            yield* play.click(under("You want", button("Coins")));
            yield* play.type(want, "300");
            yield* play.click(under("You give", button("Bux")));
            yield* play.expect(Locator.text("This tower holds 7.")).toExist();
            yield* play.click(under("You give", button("Coins")));
            yield* play.expect(Locator.text("This tower holds 1200.")).toExist();
            yield* play.click(under("You give", button("Costume")));
            yield* play.click("Propose Trade");
            assert.deepStrictEqual(proposed, {
                mechanism: "splice",
                game: "tinytower",
                proposerPlayerId: "AAAA",
                counterpartyPlayerId: null,
                gives: splice({ kind: "costume", item: "Pirate" }),
                wants: splice({ kind: "coins", amount: 300 }),
                ttlHours: 24,
            });
        }).pipe(
            provideApp("/trades", {
                ...network,
                "POST /v1/treasury/trades": (request) => {
                    proposed = bodyOf(request);
                    return Response.json(trade);
                },
            })
        );
    });

    it.effect("shows one tower's items at a time, and says when they cannot be read", () =>
        Effect.gen(function* () {
            const play = yield* open;
            const unreadable = Locator.text("Could not read this tower's items; type the item by hand.");
            yield* play.click("New Trade");
            yield* play.click(tower("AAAA"));
            yield* play.expect(button("another")).toExist();
            yield* play.expect(unreadable).toBeAbsent();
            yield* play.click(tower("BBBB"));
            yield* play.expect(button("another")).toBeAbsent();
            yield* play.expect(unreadable).toExist();
            yield* play.click(tower("AAAA"));
            yield* play.expect(button("another")).toExist();
        }).pipe(
            provideApp("/trades", {
                ...network,
                // What the treasury answers with before it is connected.
                "GET /v1/treasury/inventory/BBBB": () => Testing.failure(403, "Forbidden"),
            })
        )
    );

    it.effect("keeps what was typed when the panel is closed and opened again", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play.click("New Trade");
            yield* play.type(want, "bit:wanted");
            yield* play.click("Never Mind");
            yield* play.expect(button("Propose Trade")).toBeAbsent();
            yield* play.click("New Trade");
            yield* play.expect(want).toHaveValue("bit:wanted");
        }).pipe(provideApp("/trades", network))
    );

    const badOffer = "That offer does not parse. Check the friend codes and items.";

    // None of these may reach the treasury, which the network has no answer from.
    it.effect("refuses what does not parse without asking", () =>
        Effect.gen(function* () {
            const play = yield* open;
            const refused = Effect.gen(function* () {
                yield* play.click("Propose Trade");
                yield* play.expect(status).toHaveText(badOffer);
            });
            yield* play.click("New Trade");
            yield* refused;

            yield* play.type(yourCode, "AAAA");
            yield* play.type(give, "bit:given");
            yield* refused;
            yield* play.type(want, "bit:wanted");
            yield* play.type(theirCode, "ZZ-ZZ");
            yield* refused;
            yield* play.type(theirCode, "ZZZZ");
            for (const ttl of ["", "0", "1.5", "200.5"]) {
                yield* play.type(hours, ttl);
                yield* refused;
            }
            yield* play.type(hours, "24");
            yield* play.type(yourCode, "TOOLONG");
            yield* refused;
            yield* play.type(yourCode, "AAAA");

            yield* play.click("Save splice");
            yield* play.click(under("You want", button("Coins")));
            for (const amount of ["", "0", "-3", "1.5", "some"]) {
                yield* play.type(want, amount);
                yield* refused;
            }
        }).pipe(provideApp("/trades", { ...network, "GET /v1/tinytower/accounts": () => linked() }))
    );

    for (const [answer, problem] of [
        [() => Testing.failure(400, "BadRequest"), badOffer],
        [
            () => Testing.failure(403, "Forbidden"),
            "The treasury cannot act for that tower. Connect it first, and make sure the tower is linked to your account.",
        ],
        [() => Testing.failure(503, "ServiceUnavailable"), "That did not go through. Try again in a moment."],
    ] as const) {
        it.effect(`keeps the form and says "${problem}" after a ${answer().status}`, () =>
            Effect.gen(function* () {
                const play = yield* open;
                yield* play.click("New Trade");
                yield* play.click(tower("AAAA"));
                yield* play.type(give, "bit:given");
                yield* play.type(want, "bit:wanted");
                yield* play.click("Propose Trade");
                yield* play.expect(status).toHaveText(problem);
                yield* play.expect(want).toHaveValue("bit:wanted");
                yield* play.expect(button("Propose Trade")).toBeDisabled(false);
            }).pipe(provideApp("/trades", { ...network, "POST /v1/treasury/trades": answer }))
        );
    }

    it.effect("leaves when the treasury says the session is over", () => {
        const history = Router.memoryHistory("/trades");
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.click("New Trade");
            yield* play.click(tower("AAAA"));
            yield* play.type(give, "bit:given");
            yield* play.type(want, "bit:wanted");
            yield* play.click("Propose Trade");
            assert.deepStrictEqual(history.loaded(), ["/"]);
        }).pipe(provideApp("/trades", { ...network, "POST /v1/treasury/trades": () => Testing.denied(401) }, history));
    });

    it.effect("cannot be submitted twice", () =>
        Effect.gen(function* () {
            const scene = yield* bareTradesPage;
            scene
                .click("New Trade")
                .type(yourCode, "AAAA")
                .type(give, "bit:given")
                .type(want, "bit:wanted")
                .click("Propose Trade")
                .expectExact(ProposeTrade)
                .expect(button("Proposing..."))
                .toBeDisabled()
                .resolve(ProposeTrade, decoded.trade)
                .expect(status)
                .toHaveText("Trade proposed!");
        })
    );
});

describe("the page of a trade", () => {
    /** A treasury holding the one trade, which its actions change. */
    const treasury = (initial: object, changes: Readonly<Record<string, object>>) => {
        let current = initial;
        const sent: Array<unknown> = [];
        const answers = Object.entries(changes).map(([action, change]) => [
            `POST /v1/treasury/trades/trade-1/${action}`,
            (request: HttpClientRequest.HttpClientRequest) => {
                sent.push(bodyOf(request));
                current = { ...current, ...change };
                return Response.json(current);
            },
        ]);
        return {
            sent,
            network: {
                ...network,
                "GET /v1/treasury/trades": () => Response.json([current]),
                "GET /v1/treasury/trades/trade-1": () => Response.json({ trade: current, legs: [], ledger: [] }),
                ...Object.fromEntries(answers),
            } satisfies Testing.Network,
        };
    };

    it.effect("tells what is traded, where it is and what happened", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play.expect(HtmlLocator.role("heading", { name: "AAAA ⇄ ZZZZ" })).toExist();
            yield* play.expect(Locator.text("Gives: bit:given")).toExist();
            yield* play.expect(Locator.text("Wants: bit:wanted")).toExist();
            yield* play.expect(Locator.text("Failed: deposit lost")).toExist();
            yield* play.expect(Locator.text("AAAA → ZZZZ")).toExist();
            yield* play.expect(Locator.text("In the Vault")).toExist();
            yield* play.expect(Locator.text("trade_proposed")).toExist();
            yield* play.expect(button("Accept Trade")).toBeAbsent();
            yield* play.expect(button("Cancel Trade")).toBeAbsent();
        }).pipe(
            provideApp("/trades/trade-1", {
                ...network,
                "GET /v1/treasury/trades/trade-1": () =>
                    Response.json({
                        trade: { ...trade, state: "failed", failureReason: "deposit lost" },
                        legs: [
                            {
                                role: "proposer",
                                fromPlayerId: "AAAA",
                                toPlayerId: "ZZZZ",
                                state: "verified",
                                itemType: "Play",
                                item: "bit:given",
                            },
                        ],
                        ledger: [{ event: "trade_proposed", at: "2026-01-01T12:00:00.000Z" }],
                    }),
            })
        )
    );

    it.effect("says when the trade does not load", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play.expect(Locator.text("Could not load. Try again in a moment.")).toExist();
        }).pipe(
            provideApp("/trades/trade-1", {
                ...network,
                "GET /v1/treasury/trades/trade-1": () => Testing.failure(404, "NotFound"),
            })
        )
    );

    it.effect("accepts a trade made to one of the visitor's towers as that tower", () => {
        const { network, sent } = treasury(
            { ...trade, proposerPlayerId: "ZZZZ", counterpartyPlayerId: "AAAA", role: "counterparty" },
            { accept: { state: "accepted" } }
        );
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.click("Accept Trade");
            assert.deepStrictEqual(sent, [{ playerId: "AAAA" }]);
            yield* play.expect(status).toHaveText("Trade accepted - the treasury is escrowing it now.");
            yield* play.expect(Locator.text("Accepted")).toExist();
            yield* play.expect(button("Accept Trade")).toBeAbsent();

            yield* Testing.follow("/trades");
            yield* play
                .expect(Locator.text("Accepted").pipe(Locator.inside(Locator.attr("href", "/trades/trade-1"))))
                .toExist();
            yield* play.expect(status).toBeAbsent();
        }).pipe(provideApp("/trades/trade-1", network));
    });

    const openOffer = { ...trade, proposerPlayerId: "ZZZZ", counterpartyPlayerId: undefined, role: undefined };

    it.effect("accepts an open offer with the tower picked", () => {
        const { network, sent } = treasury(openOffer, {
            accept: { state: "accepted", counterpartyPlayerId: "BBBB", role: "counterparty" },
        });
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.expect(button("Cancel Trade")).toBeAbsent();
            yield* play.expect(button("Accept Trade")).toBeDisabled();
            yield* play.click(button("BBBB"));
            yield* play.click("Accept Trade");
            assert.deepStrictEqual(sent, [{ playerId: "BBBB" }]);
            yield* play.expect(HtmlLocator.role("heading", { name: "ZZZZ ⇄ BBBB" })).toExist();
        }).pipe(provideApp("/trades/trade-1", network));
    });

    it.effect("accepts an open offer with the visitor's only tower, without asking", () => {
        const { network, sent } = treasury(openOffer, { accept: { state: "accepted" } });
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.click("Accept Trade");
            assert.deepStrictEqual(sent, [{ playerId: "AAAA" }]);
        }).pipe(provideApp("/trades/trade-1", { ...network, "GET /v1/tinytower/accounts": () => linked("AAAA") }));
    });

    it.effect("follows a trade until it is finished", () => {
        const { network } = treasury(openOffer, { accept: { state: "accepted" } });
        let state = "proposed";
        let asked = 0;
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.click(button("AAAA"));
            state = "accepted";
            yield* play.click("Accept Trade");
            yield* play.expect(status).toHaveText("Trade accepted - the treasury is escrowing it now.");

            state = "releasing";
            yield* TestClock.adjust("5 seconds");
            yield* play.expect(Locator.text("Releasing")).toExist();
            yield* play.expect(status).toExist();

            state = "settled";
            yield* TestClock.adjust("5 seconds");
            yield* play.expect(Locator.text("Settled")).toExist();
            yield* play.expect(status).toBeAbsent();

            const before = asked;
            yield* TestClock.adjust("1 minute");
            assert.strictEqual(asked, before);
        }).pipe(
            provideApp("/trades/trade-1", {
                ...network,
                "GET /v1/treasury/trades/trade-1": () => {
                    asked++;
                    return Response.json({ trade: { ...openOffer, state }, legs: [], ledger: [] });
                },
            })
        );
    });

    it.effect("accepts an open offer with a friend code typed by hand, once it is one", () => {
        const { network, sent } = treasury(openOffer, { accept: { state: "accepted" } });
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.type(textbox, "not a code");
            yield* play.click("Accept Trade");
            yield* play.expect(status).toHaveText("That offer does not parse. Check the friend codes and items.");
            yield* play.type(textbox, " bbbb ");
            yield* play.click("Accept Trade");
            assert.deepStrictEqual(sent, [{ playerId: "BBBB" }]);
            yield* play.expect(status).toHaveText("Trade accepted - the treasury is escrowing it now.");
        }).pipe(
            provideApp("/trades/trade-1", {
                ...network,
                "GET /v1/tinytower/accounts": () => Testing.failure(500, "InternalServerError"),
            })
        );
    });

    it.effect("cancels", () => {
        const { network } = treasury(trade, { cancel: { state: "cancelled" } });
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.expect(button("Accept Trade")).toBeAbsent();
            yield* play.click("Cancel Trade");
            yield* play.expect(status).toHaveText("Trade cancelled.");
            yield* play.expect(Locator.text("Cancelled")).toExist();
            yield* play.expect(button("Cancel Trade")).toBeAbsent();
        }).pipe(provideApp("/trades/trade-1", network));
    });

    it.effect("confirms a splice, then waits for the other trader", () => {
        const { network } = treasury(
            { ...trade, mechanism: "splice", state: "awaiting_confirmation" },
            { confirm: { proposerConfirmedAt: "2026-01-02T12:00:00.000Z" } }
        );
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.expect(containing("close your game and do not play until it settles")).toExist();
            yield* play.click("I Understand - Confirm the Splice");
            yield* play.expect(Locator.text("Confirmation recorded.")).toExist();
            yield* play.expect(Locator.text("You have confirmed. Waiting for the other trader.")).toExist();
            yield* play.expect(button("I Understand - Confirm the Splice")).toBeAbsent();
            yield* play.expect(button("Cancel Trade")).toBeDisabled(false);
        }).pipe(provideApp("/trades/trade-1", network));
    });

    const incoming = { ...trade, proposerPlayerId: "ZZZZ", counterpartyPlayerId: "AAAA", role: "counterparty" };
    const notAllowed =
        "The treasury cannot act for that tower. Connect it first, and make sure the tower is linked to your account.";
    const conflict = "This trade has moved on; refresh to see where it stands.";
    const actionFailed = "That did not go through. Try again in a moment.";
    for (const [name, action, answer, problem] of [
        ["Accept Trade", "accept", () => Testing.failure(403, "Forbidden"), notAllowed],
        ["Accept Trade", "accept", () => Testing.failure(409, "Conflict"), conflict],
        ["Accept Trade", "accept", () => Testing.failure(503, "ServiceUnavailable"), actionFailed],
        ["Cancel Trade", "cancel", () => Testing.failure(409, "Conflict"), conflict],
        ["Cancel Trade", "cancel", () => Testing.denied(403), actionFailed],
        ["Cancel Trade", "cancel", () => Testing.failure(404, "NotFound"), actionFailed],
    ] as const) {
        it.effect(`says "${problem}" when ${action} answers ${answer().status}`, () =>
            Effect.gen(function* () {
                const play = yield* open;
                yield* play.click(name);
                yield* play.expect(status).toHaveText(problem);
                yield* play.expect(button(name)).toBeDisabled(false);
            }).pipe(
                provideApp("/trades/trade-1", {
                    ...treasury(incoming, {}).network,
                    [`POST /v1/treasury/trades/trade-1/${action}`]: answer,
                })
            )
        );
    }

    it.effect("takes one action at a time", () =>
        Effect.gen(function* () {
            const scene = yield* HtmlScene.make(TradeDetailPageNoDeps, { language: "en", tradeId: "trade-1" });
            scene
                .expect(Locator.text("Loading..."))
                .toExist()
                .keepPending("towers")
                .loaded("detail", { ...decoded, trade: { ...decoded.trade, role: "counterparty" } })
                .click("Cancel Trade")
                .expectExact(CancelTrade)
                .expect(button("Cancel Trade"))
                .toBeDisabled()
                .expect(button("Accepting..."))
                .toBeDisabled()
                .resolve(CancelTrade, decoded.trade)
                .expect(button("Accept Trade"))
                .toBeDisabled(false);
        })
    );

    it.effect("leaves when an action finds the session over", () => {
        const history = Router.memoryHistory("/trades/trade-1");
        let over = false;
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.click("Cancel Trade");
            assert.include(history.loaded(), "/");
        }).pipe(
            provideApp(
                "/trades/trade-1",
                {
                    ...treasury(trade, {}).network,
                    "GET /v1/treasury/trades/trade-1": () =>
                        over ? Testing.denied(401) : Response.json({ trade, legs: [], ledger: [] }),
                    "POST /v1/treasury/trades/trade-1/cancel": () => {
                        over = true;
                        return Testing.denied(401);
                    },
                },
                history
            )
        );
    });
});
