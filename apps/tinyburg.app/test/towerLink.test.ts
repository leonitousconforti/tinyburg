import type { HttpClientRequest } from "effect/http";

import { Effect, Latch, Schema as S } from "effect";
import { TestClock } from "effect/testing";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

// @vitest-environment happy-dom
import { assert, describe, it } from "@effect/vitest";
import * as Testing from "@tinyburg/shared-ui/Testing";

import { App } from "../client/App.ts";
import { props, provideApp, signedIn } from "./fixtures.ts";

const button = (name: string) => HtmlLocator.role("button", { name });
const friendCode = Locator.attr("name", "friend-code");
const email = Locator.attr("name", "email");
const verificationCode = Locator.attr("name", "verification-code");
const alert = HtmlLocator.role("alert");

const requestFailed = "We couldn't reach your tower. Please double-check your friend code and try again.";
const verifyFailed = "That code didn't work. Please check it and try again, or resend the email.";
const resendFailed = "We couldn't resend the email. Please try again in a moment.";

const done = () => new Response(null);

const decodeJson = S.decodeSync(S.fromJsonString(S.Unknown));

/** Answers `done`, and keeps what it was sent. */
const recording = () => {
    const sent: Array<unknown> = [];
    const answer = (request: HttpClientRequest.HttpClientRequest) => {
        sent.push(request.body._tag === "Uint8Array" ? decodeJson(new TextDecoder().decode(request.body.body)) : null);
        return done();
    };
    return { sent, answer };
};

const openApp = HtmlPlay.make(App, props());
type Play = Effect.Success<typeof openApp>;

/** Opens the app with every POST unanswered for as long as `gate` is closed. */
const openAppBehind = (gate: Latch.Latch) => openApp.pipe(Testing.hold(gate, (request) => request.method === "POST"));

const requestCode = (play: Play) =>
    Effect.gen(function* () {
        yield* play.type(friendCode, "A1B2");
        yield* play.type(email, "vera@example.com");
        yield* play.click("Send Verification Code");
    });

describe("linking a tower", () => {
    it.effect("asks for a code, presents it, and goes to my towers", () => {
        const link = recording();
        const verify = recording();
        const history = Router.memoryHistory("/towers/@link/tinytower");
        return Effect.gen(function* () {
            const play = yield* openApp;
            yield* play.expect(Locator.text("TinyTower")).toExist();
            yield* play.expect(Locator.text("Step 1 of 2")).toExist();

            yield* play.type(friendCode, "a-1 b2");
            yield* play.expect(friendCode).toHaveValue("A1B2");
            yield* play.type(friendCode, "A1B2!");
            yield* play.expect(friendCode).toHaveValue("A1B2");
            yield* play.type(email, " vera@example.com ");
            yield* play.click("Send Verification Code");
            assert.deepStrictEqual(link.sent, [{ playerId: "A1B2", email: "vera@example.com" }]);

            yield* play.expect(Locator.text("Step 2 of 2")).toExist();
            yield* play.expect(Locator.text("vera@example.com")).toExist();
            yield* play.expect(verificationCode).toBeFocused();

            yield* play.type(verificationCode, " 1234 ");
            yield* play.click("Link My Tower");
            assert.deepStrictEqual(verify.sent, [{ verificationCode: "1234" }]);
            assert.deepStrictEqual(history.entries(), ["/towers/@link/tinytower", "/towers/@me"]);
            yield* play.expect(Locator.text("A1B2")).toExist();
        }).pipe(
            provideApp(
                "/towers/@link/tinytower",
                {
                    ...signedIn,
                    "POST /v1/tinytower/accounts": link.answer,
                    "POST /v1/tinytower/accounts/A1B2/verify": verify.answer,
                    "GET /v1/tinytower/accounts": () =>
                        Response.json([{ playerId: "A1B2", createdAt: "2026-01-01T00:00:00.000Z" }]),
                },
                history
            )
        );
    });

    it.effect("links to the game the page is for", () => {
        const link = recording();
        const verify = recording();
        return Effect.gen(function* () {
            const play = yield* openApp;
            yield* play.expect(Locator.text("TinyTower Classic")).toExist();
            yield* requestCode(play);
            yield* play.type(verificationCode, "1234");
            yield* play.click("Link My Tower");
            assert.strictEqual(link.sent.length, 1);
            assert.strictEqual(verify.sent.length, 1);
        }).pipe(
            provideApp("/towers/@link/tinytowerclassic", {
                ...signedIn,
                "POST /v1/tinytowerclassic/accounts": link.answer,
                "POST /v1/tinytowerclassic/accounts/A1B2/verify": verify.answer,
                "GET /v1/tinytower/accounts": () => Response.json([]),
            })
        );
    });

    it.effect("starts over for another game", () =>
        Effect.gen(function* () {
            const play = yield* openApp;
            yield* requestCode(play);
            yield* play.expect(Locator.text("Step 2 of 2")).toExist();
            yield* Testing.follow("/towers/@link/tinytowerclassic");
            yield* play.expect(Locator.text("Step 1 of 2")).toExist();
            yield* play.expect(friendCode).toHaveValue("");
        }).pipe(
            provideApp("/towers/@link/tinytower", {
                ...signedIn,
                "POST /v1/tinytower/accounts": done,
            })
        )
    );
});

describe("asking for a code", () => {
    it.effect("says so when it did not work, and lets the visitor try again", () => {
        let answer = () => Testing.failure(409, "Conflict");
        return Effect.gen(function* () {
            const play = yield* openApp;
            yield* requestCode(play);
            yield* play.expect(alert).toHaveText(requestFailed);
            yield* play.expect(friendCode).toHaveValue("A1B2");

            answer = done;
            yield* play.click("Send Verification Code");
            yield* play.expect(alert).toBeAbsent();
            yield* play.expect(Locator.text("Step 2 of 2")).toExist();
        }).pipe(
            provideApp("/towers/@link/tinytower", {
                ...signedIn,
                "POST /v1/tinytower/accounts": () => answer(),
            })
        );
    });

    it.effect("says the same when the session has ended, and stays on the page", () =>
        Effect.gen(function* () {
            const play = yield* openApp;
            yield* requestCode(play);
            yield* play.expect(alert).toHaveText(requestFailed);
            yield* play.expect(Locator.text("Step 1 of 2")).toExist();
        }).pipe(
            provideApp("/towers/@link/tinytower", {
                ...signedIn,
                "POST /v1/tinytower/accounts": () => Testing.denied(401),
            })
        )
    );

    it.effect("sends nothing for a friend code that cannot be one", () =>
        Effect.gen(function* () {
            const play = yield* openApp;
            yield* play.type(friendCode, "ABCDEFG");
            yield* play.type(email, "vera@example.com");
            yield* play.click("Send Verification Code");
            yield* play.expect(alert).toHaveText(requestFailed);
        }).pipe(provideApp("/towers/@link/tinytower", signedIn))
    );
});

describe("presenting the code", () => {
    it.effect("says so when it did not work, and forgets that after going back for another", () => {
        let answer = () => Testing.failure(400, "BadRequest");
        return Effect.gen(function* () {
            const play = yield* openApp;
            yield* requestCode(play);
            yield* play.type(verificationCode, "9999");
            yield* play.click("Link My Tower");
            yield* play.expect(alert).toHaveText(verifyFailed);
            yield* play.expect(button("Link My Tower")).toBeDisabled(false);

            yield* play.click("← Go back");
            yield* play.expect(friendCode).toBeFocused();
            yield* play.expect(friendCode).toHaveValue("A1B2");
            yield* play.expect(email).toHaveValue("vera@example.com");
            yield* play.click("Send Verification Code");
            yield* play.expect(alert).toBeAbsent();
            yield* play.expect(verificationCode).toHaveValue("");

            answer = done;
            yield* play.type(verificationCode, "1234");
            yield* play.click("Link My Tower");
            yield* play.expect(HtmlLocator.role("heading", { name: "My Towers" })).toExist();
        }).pipe(
            provideApp("/towers/@link/tinytower", {
                ...signedIn,
                "POST /v1/tinytower/accounts": done,
                "POST /v1/tinytower/accounts/A1B2/verify": () => answer(),
                "GET /v1/tinytower/accounts": () => Response.json([]),
            })
        );
    });

    it.effect("resends the email, and rests before offering to again", () => {
        const link = recording();
        return Effect.gen(function* () {
            const play = yield* openApp;
            yield* requestCode(play);
            yield* play.click("Resend email");
            assert.deepStrictEqual(link.sent[1], { playerId: "A1B2", email: "vera@example.com" });
            yield* play.expect(button("Sent!")).toBeDisabled();
            yield* TestClock.adjust("2 seconds");
            yield* play.expect(button("Resend email")).toBeDisabled(false);
        }).pipe(provideApp("/towers/@link/tinytower", { ...signedIn, "POST /v1/tinytower/accounts": link.answer }));
    });

    it.effect("offers to resend a new code at once", () =>
        Effect.gen(function* () {
            const play = yield* openApp;
            yield* requestCode(play);
            yield* play.click("Resend email");
            yield* play.expect(button("Sent!")).toBeDisabled();
            yield* play.click("← Go back");
            yield* play.click("Send Verification Code");
            yield* play.expect(button("Resend email")).toBeDisabled(false);
        }).pipe(provideApp("/towers/@link/tinytower", { ...signedIn, "POST /v1/tinytower/accounts": done }))
    );

    it.effect("says so when the email could not be resent", () => {
        let answer = done;
        return Effect.gen(function* () {
            const play = yield* openApp;
            yield* requestCode(play);
            answer = () => Testing.failure(503, "ServiceUnavailable");
            yield* play.click("Resend email");
            yield* play.expect(alert).toHaveText(resendFailed);
            yield* play.expect(button("Resend email")).toBeDisabled();
            yield* TestClock.adjust("2 seconds");
            yield* play.expect(button("Resend email")).toBeDisabled(false);
        }).pipe(provideApp("/towers/@link/tinytower", { ...signedIn, "POST /v1/tinytower/accounts": () => answer() }));
    });
});

describe("while a request is out", () => {
    it.effect("holds the button that sent it", () =>
        Effect.gen(function* () {
            const gate = yield* Latch.make();
            const play = yield* openAppBehind(gate);
            yield* requestCode(play);
            yield* play.expect(button("Sending...")).toBeDisabled();
            yield* gate.open;
            yield* play.expect(button("Link My Tower")).toBeDisabled(false);
        }).pipe(provideApp("/towers/@link/tinytower", { ...signedIn, "POST /v1/tinytower/accounts": done }))
    );

    it.effect("keeps to the tower a code was asked for when the form is edited meanwhile", () => {
        const link = recording();
        const verify = recording();
        return Effect.gen(function* () {
            const gate = yield* Latch.make();
            const play = yield* openAppBehind(gate);
            yield* requestCode(play);
            yield* play.type(friendCode, "ZZZ");
            yield* play.type(email, "other@example.com");
            yield* gate.open;
            yield* play.expect(Locator.text("vera@example.com")).toExist();

            yield* play.click("Resend email");
            assert.deepStrictEqual(link.sent[1], { playerId: "A1B2", email: "vera@example.com" });
            yield* play.type(verificationCode, "1234");
            yield* play.click("Link My Tower");
            assert.deepStrictEqual(verify.sent, [{ verificationCode: "1234" }]);
        }).pipe(
            provideApp("/towers/@link/tinytower", {
                ...signedIn,
                "POST /v1/tinytower/accounts": link.answer,
                "POST /v1/tinytower/accounts/A1B2/verify": verify.answer,
                "GET /v1/tinytower/accounts": () => Response.json([]),
            })
        );
    });

    it.effect("goes to my towers once a code is accepted, even from step one", () => {
        const history = Router.memoryHistory("/towers/@link/tinytower");
        return Effect.gen(function* () {
            const gate = yield* Latch.make(true);
            const play = yield* openAppBehind(gate);
            yield* requestCode(play);
            yield* gate.close;
            yield* play.type(verificationCode, "1234");
            yield* play.click("Link My Tower");
            yield* play.click("← Go back");
            yield* gate.open;
            yield* play.expect(HtmlLocator.role("heading", { name: "My Towers" })).toExist();
            assert.deepStrictEqual(history.entries(), ["/towers/@link/tinytower", "/towers/@me"]);
        }).pipe(
            provideApp(
                "/towers/@link/tinytower",
                {
                    ...signedIn,
                    "POST /v1/tinytower/accounts": done,
                    "POST /v1/tinytower/accounts/A1B2/verify": done,
                    "GET /v1/tinytower/accounts": () => Response.json([]),
                },
                history
            )
        );
    });

    it.effect("holds both steps' buttons while a code is being verified", () =>
        Effect.gen(function* () {
            const gate = yield* Latch.make(true);
            const play = yield* openAppBehind(gate);
            yield* requestCode(play);
            yield* gate.close;
            yield* play.type(verificationCode, "9999");
            yield* play.click("Link My Tower");
            yield* play.expect(button("Verifying...")).toBeDisabled();
            yield* play.click("← Go back");
            yield* play.expect(button("Sending...")).toBeDisabled();
            yield* gate.open;
            yield* play.expect(button("Send Verification Code")).toBeDisabled(false);
        }).pipe(
            provideApp("/towers/@link/tinytower", {
                ...signedIn,
                "POST /v1/tinytower/accounts": done,
                "POST /v1/tinytower/accounts/A1B2/verify": () => Testing.failure(400, "BadRequest"),
            })
        )
    );

    it.effect("still links the tower of a visitor who leaves while its code is being verified", () => {
        let linked = false;
        return Effect.gen(function* () {
            const gate = yield* Latch.make(true);
            const play = yield* openAppBehind(gate);
            yield* requestCode(play);
            yield* gate.close;
            yield* play.type(verificationCode, "1234");
            yield* play.click("Link My Tower");
            yield* Testing.follow("/towers/@me");
            yield* play.expect(Locator.text("No towers linked yet")).toExist();
            yield* gate.open;
            yield* play.expect(Locator.text("A1B2")).toExist();
        }).pipe(
            provideApp("/towers/@link/tinytower", {
                ...signedIn,
                "POST /v1/tinytower/accounts": done,
                "POST /v1/tinytower/accounts/A1B2/verify": () => {
                    linked = true;
                    return done();
                },
                "GET /v1/tinytower/accounts": () =>
                    Response.json(linked ? [{ playerId: "A1B2", createdAt: "2026-01-01T00:00:00.000Z" }] : []),
            })
        );
    });
});
