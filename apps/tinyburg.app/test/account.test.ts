import { Array as Arr, Effect, Latch, Option, Schema as S } from "effect";
import { UrlParams } from "effect/http";
import { TestClock } from "effect/testing";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";

// @vitest-environment happy-dom
import { assert, describe, it } from "@effect/vitest";
import * as Testing from "@tinyburg/shared-ui/Testing";

import { App } from "../client/App.ts";
import { AccountPageNoDeps } from "../client/pages/account.ts";
import { OAuthAccount, Session, User } from "../domain/models.ts";
import { props, provideApp, signedIn, user } from "./fixtures.ts";

const laptop = {
    id: "0b7c6a52-5c0e-4c43-9a0e-2f1c4a1f0f11",
    userId: user.id,
    createdAt: "2026-01-01T12:00:00.000Z",
    expiresAt: "2026-02-01T12:00:00.000Z",
    lastSeenAt: "2026-01-02T12:00:00.000Z",
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0",
    ip: "203.0.113.7",
    current: true,
};
const phone = {
    ...laptop,
    id: "1c8d7b63-6d1f-4d54-8b1f-3a2d5b2a1a22",
    lastSeenAt: "2026-01-02T10:00:00.000Z",
    userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    ip: null,
    current: false,
};
const television = { ...phone, id: "2d9e8c74-7e2a-4e65-9c2a-4b3e6c3b2b33", userAgent: null };

const google = {
    userId: user.id,
    provider: "google",
    providerAccountId: "g-1",
    email: "vera@example.com",
    displayName: "Vera",
    avatarUrl: null,
    createdAt: "2026-01-01T12:00:00.000Z",
    lastLoginAt: "2026-01-02T12:00:00.000Z",
};
const discord = { ...google, provider: "discord", providerAccountId: "d-1", email: null, displayName: "vera#1" };

const network: Testing.Network = {
    ...signedIn,
    "GET /auth/sessions": () => Response.json([laptop, phone]),
    "GET /auth/accounts": () => Response.json([google]),
};

const unauthorized = () => Testing.failure(401, "Unauthorized");
const broken = () => Testing.failure(500, "InternalServerError");

const button = (name: string) => HtmlLocator.role("button", { name });
const titled = (title: string) => Locator.attr("title", title);
const containing = (text: string) => Locator.text(text, { exact: false });
const status = HtmlLocator.role("status");

const signOutPhone = titled("Sign out of Safari on iPhone");
const loadFailed = Locator.text("We couldn't load this. Please try again.");

const open = HtmlPlay.make(App, props());

/** What a scene of the page alone starts from, which fetches nothing by itself. */
const sceneProps = {
    language: "en" as const,
    user: S.decodeSync(User.json)(user),
    link: undefined,
    error: undefined,
};
const SessionSummary = S.Struct({ ...Session.json.fields, current: S.Boolean });
const loaded = {
    sessions: S.decodeUnknownSync(S.toCodecJson(S.Array(SessionSummary)))([laptop, phone]),
    accounts: S.decodeUnknownSync(S.toCodecJson(S.Array(OAuthAccount.json)))([google, discord]),
};

describe("the account page", () => {
    it.effect("lists where the visitor is signed in, and what they sign in with", () =>
        Effect.gen(function* () {
            yield* TestClock.setTime(Date.parse(laptop.lastSeenAt));
            const play = yield* open;
            yield* play.expect(HtmlLocator.role("heading", { name: "Vera's account" })).toExist();
            yield* play.expect(Locator.text("Firefox on Windows")).toExist();
            yield* play.expect(Locator.text("This device")).toExist();
            yield* play.expect(containing("203.0.113.7")).toHaveText("Last active now · 203.0.113.7");
            yield* play.expect(Locator.text("Safari on iPhone")).toExist();
            yield* play.expect(Locator.text("Last active 2 hours ago")).toExist();

            yield* play.expect(Locator.text("vera@example.com")).toExist();
            yield* play.expect(Locator.attr("href", "/auth/discord/link")).toHaveAttribute("rel", "external");
            yield* play.expect(status).toBeAbsent();
        }).pipe(provideApp("/account", network))
    );

    it.effect("calls a browser it knows nothing about an unknown device", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play.expect(Locator.text("Unknown device")).toExist();
        }).pipe(provideApp("/account", { ...network, "GET /auth/sessions": () => Response.json([television]) }))
    );

    it.effect("says so when the lists cannot be loaded", () =>
        Effect.gen(function* () {
            const play = yield* open;
            yield* play.expect(loadFailed).toHaveCount(2);
        }).pipe(provideApp("/account", { ...network, "GET /auth/sessions": broken, "GET /auth/accounts": broken }))
    );

    it("shows that it is loading, and then which action is running", () => {
        HtmlScene.start(AccountPageNoDeps, sceneProps)
            .expect(Locator.text("Loading your sessions..."))
            .toExist()
            .expect(Locator.text("Loading..."))
            .toExist()
            .loaded("sessions", loaded.sessions)
            .loaded("accounts", loaded.accounts)
            .click(signOutPhone)
            .expect(signOutPhone)
            .toHaveText("...")
            .expect(signOutPhone)
            .toBeDisabled()
            .expect(titled("Sign out of this browser"))
            .toBeDisabled(false)
            .expect(button("Sign out 1 other session"))
            .toBeDisabled()
            .expect(button("Sign out everywhere"))
            .toBeDisabled();
    });
});

describe("how connecting a provider went", () => {
    const outcomes = {
        "link=linked": "Connected. You can now sign in with it.",
        "link=alreadyLinked": "That account was already connected.",
        "link=taken": "That account is already connected to a different Tinyburg account.",
        "error=oauth_denied": "Connecting that account was cancelled.",
        "error=invalid_oauth_intent": "That attempt expired or was interrupted. Please try connecting again.",
        "error=server_error": "We couldn't connect that account. Please try again.",
    };
    for (const [search, text] of Object.entries(outcomes)) {
        it.effect(`is said on arriving with ${search}`, () =>
            Effect.gen(function* () {
                const play = yield* open;
                yield* play.expect(status).toHaveText(text);
            }).pipe(provideApp(`/account?${search}`, network))
        );
    }
});

it.effect("the account page starts afresh when only its search changes", () => {
    let asked = 0;
    return Effect.gen(function* () {
        const play = yield* open;
        yield* play.expect(status).toExist();
        yield* Testing.follow("/account");
        yield* play.expect(status).toBeAbsent();
        assert.strictEqual(asked, 2);
    }).pipe(
        provideApp("/account?link=linked", {
            ...network,
            "GET /auth/sessions": () => {
                asked = asked + 1;
                return Response.json([laptop, phone]);
            },
        })
    );
});

describe("signing sessions out", () => {
    it.effect("ends another browser's session and takes it off the list", () => {
        let sessions = [laptop, phone];
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.click(signOutPhone);
            yield* play.expect(status).toHaveText("Signed out of 1 session.");
            yield* play.expect(signOutPhone).toBeAbsent();
            yield* play.expect(button("No other sessions")).toBeDisabled();
        }).pipe(
            provideApp("/account", {
                ...network,
                "GET /auth/sessions": () => Response.json(sessions),
                [`DELETE /auth/sessions/${phone.id}`]: () => {
                    sessions = [laptop];
                    return Response.json({ revoked: 1, signedOut: false });
                },
            })
        );
    });

    it.effect("ends every other session at once", () => {
        let sessions = [laptop, phone, television];
        const scopes: Array<Option.Option<string>> = [];
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.click("Sign out 2 other sessions");
            yield* play.expect(status).toHaveText("Signed out of 2 sessions.");
            yield* play.expect(button("No other sessions")).toBeDisabled();
            assert.deepStrictEqual(scopes, [Option.some("others")]);
        }).pipe(
            provideApp("/account", {
                ...network,
                "GET /auth/sessions": () => Response.json(sessions),
                "DELETE /auth/sessions": (request) => {
                    sessions = [laptop];
                    scopes.push(UrlParams.getFirst(request.urlParams, "scope"));
                    return Response.json({ revoked: 2, signedOut: false });
                },
            })
        );
    });

    // Asking for the sessions again would only be refused, which is no way to
    // say goodbye.
    const goodbyes = {
        "this browser": [titled("Sign out of this browser"), `DELETE /auth/sessions/${laptop.id}`, Option.none()],
        everywhere: [button("Sign out everywhere"), "DELETE /auth/sessions", Option.some("all")],
    } as const;
    for (const [name, [control, route, scope]] of Object.entries(goodbyes)) {
        it.effect(`leaves for the front page on signing out of ${name}`, () => {
            const history = Router.memoryHistory("/account");
            const scopes: Array<Option.Option<string>> = [];
            let asked = 0;
            return Effect.gen(function* () {
                const play = yield* open;
                yield* play.click(control);
                assert.deepStrictEqual(history.loaded(), ["/"]);
                assert.deepStrictEqual(scopes, [scope]);
                assert.strictEqual(asked, 1);
                yield* play.expect(status).toBeAbsent();
            }).pipe(
                provideApp(
                    "/account",
                    {
                        ...network,
                        "GET /auth/sessions": () => {
                            asked = asked + 1;
                            return Response.json([laptop, phone]);
                        },
                        [route]: (request) => {
                            scopes.push(UrlParams.getFirst(request.urlParams, "scope"));
                            return Response.json({ revoked: 1, signedOut: true });
                        },
                    },
                    history
                )
            );
        });
    }

    it.effect("still signs out everywhere when the visitor does not wait for it", () => {
        let revoked = false;
        return Effect.gen(function* () {
            const gate = yield* Latch.make();
            const play = yield* open.pipe(Testing.hold(gate, (request) => request.method === "DELETE"));
            yield* play.click("Sign out everywhere");
            yield* Testing.follow("/about");
            yield* play.expect(HtmlLocator.role("heading", { name: "Vera's account" })).toBeAbsent();
            assert.isFalse(revoked);
            yield* gate.open;
            yield* TestHost.settle;
            assert.isTrue(revoked);
        }).pipe(
            provideApp("/account", {
                ...network,
                "DELETE /auth/sessions": () => {
                    revoked = true;
                    return Response.json({ revoked: 2, signedOut: true });
                },
            })
        );
    });

    it.effect("says when it did not work, and the next try clears that", () => {
        let works = false;
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.click(signOutPhone);
            yield* play.expect(status).toHaveText("That didn't work. Please try again.");
            yield* play.expect(signOutPhone).toBeDisabled(false);
            works = true;
            yield* play.click(signOutPhone);
            yield* play.expect(status).toHaveText("Signed out of 1 session.");
        }).pipe(
            provideApp("/account", {
                ...network,
                [`DELETE /auth/sessions/${phone.id}`]: () =>
                    works ? Response.json({ revoked: 1, signedOut: false }) : broken(),
            })
        );
    });

    it.effect("keeps the list, as of when it was read, until it can be read again", () => {
        let works = true;
        return Effect.gen(function* () {
            yield* TestClock.setTime(Date.parse(laptop.lastSeenAt));
            const play = yield* open;
            works = false;
            yield* TestClock.adjust("3 hours");
            yield* play.click(signOutPhone);
            yield* play.expect(status).toHaveText("Signed out of 1 session.");
            yield* play.expect(Locator.text("Last active 2 hours ago")).toExist();
            yield* play.expect(loadFailed).toBeAbsent();
            works = true;
            yield* play.click(signOutPhone);
            yield* play.expect(Locator.text("Last active 5 hours ago")).toExist();
        }).pipe(
            provideApp("/account", {
                ...network,
                "GET /auth/sessions": () => (works ? Response.json([laptop, phone]) : broken()),
                [`DELETE /auth/sessions/${phone.id}`]: () => Response.json({ revoked: 1, signedOut: false }),
            })
        );
    });
});

describe("the ways to sign in", () => {
    it.effect("can be disconnected, down to the last one", () => {
        let accounts = [google, discord];
        return Effect.gen(function* () {
            const play = yield* open;
            yield* play.expect(Locator.attr("href", "/auth/discord/link")).toBeAbsent();
            yield* play.click(titled("Disconnect Discord"));
            yield* play.expect(status).toHaveText("Disconnected.");
            yield* play.expect(Locator.attr("href", "/auth/discord/link")).toExist();
            yield* play.expect(titled("This is the only way you have left to sign in")).toBeDisabled();
        }).pipe(
            provideApp("/account", {
                ...network,
                "GET /auth/accounts": () => Response.json(accounts),
                "DELETE /auth/accounts/discord/d-1": () => {
                    accounts = [google];
                    return new Response(null, { status: 204 });
                },
            })
        );
    });

    const refusals = [
        {
            name: "the last one",
            answer: () => Testing.failure(409, "Conflict"),
            text: "That's your only way to sign in, so it has to stay connected.",
        },
        { name: "one for another reason", answer: broken, text: "That didn't work. Please try again." },
    ];
    for (const { name, answer, text } of refusals) {
        it.effect(`say so when the server refuses to disconnect ${name}`, () =>
            Effect.gen(function* () {
                const play = yield* open;
                yield* play.click(titled("Disconnect Discord"));
                yield* play.expect(status).toHaveText(text);
            }).pipe(
                provideApp("/account", {
                    ...network,
                    "GET /auth/accounts": () => Response.json([google, discord]),
                    "DELETE /auth/accounts/discord/d-1": answer,
                })
            )
        );
    }
});

describe("a session that ended somewhere else", () => {
    it.effect("sends the visitor to the front page when the lists are refused", () => {
        const history = Router.memoryHistory("/account");
        return Effect.gen(function* () {
            yield* open;
            assert.deepStrictEqual(history.loaded(), ["/"]);
        }).pipe(provideApp("/account", { ...network, "GET /auth/accounts": unauthorized }, history));
    });

    const refused = {
        "signing a session out": [signOutPhone, `DELETE /auth/sessions/${phone.id}`],
        "signing out everywhere": [button("Sign out everywhere"), "DELETE /auth/sessions"],
        "disconnecting a provider": [titled("Disconnect Google"), "DELETE /auth/accounts/google/g-1"],
    } as const;
    for (const [name, [control, route]] of Object.entries(refused)) {
        it.effect(`sends the visitor to the front page when ${name} is refused`, () => {
            const history = Router.memoryHistory("/account");
            let ended = false;
            return Effect.gen(function* () {
                const play = yield* open;
                ended = true;
                yield* play.click(control);
                // Each refused request asks to leave, and a list read again is one.
                assert.deepStrictEqual(Arr.dedupe(history.loaded()), ["/"]);
                yield* play.expect(status).toBeAbsent();
            }).pipe(
                provideApp(
                    "/account",
                    {
                        ...signedIn,
                        "GET /auth/sessions": () => (ended ? unauthorized() : Response.json([laptop, phone])),
                        "GET /auth/accounts": () => (ended ? unauthorized() : Response.json([google, discord])),
                        [route]: unauthorized,
                    },
                    history
                )
            );
        });
    }
});
