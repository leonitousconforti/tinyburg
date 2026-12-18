import { DateTime, Layer, Match, Option, Schema as S } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, UiHttpApi, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import type { AccountMessages } from "../messages/types.ts";

import { Language, longDate, relativeTime } from "@tinyburg/shared-ui/Internationalization";
import { onSignedOut } from "@tinyburg/shared-ui/Requests";

import { OAuthAccount, User } from "../../domain/models.ts";
import { AuthApi } from "../../shared/auth.ts";
import { Auth } from "../backend.ts";
import { messagesFor } from "../messages/index.ts";
import { classifyOAuthError } from "../oauthErrors.ts";
import { leaveSession } from "../routes.ts";
import { appBackLink, banner, card, dangerButton, quietButton } from "../ui/chrome.ts";
import { discordIcon, googleIcon } from "../ui/icons.ts";

type LinkedAccount = typeof OAuthAccount.json.Type;
type OAuthProviderName = typeof OAuthAccount.fields.provider.Type;

/** One signed-in browser as /auth/sessions lists it, and whether it is the one asking. */
type SessionSummary = (typeof GetSessions.success.Type)[number];

// QUERIES

const endpoint = { api: AuthApi, client: Auth, group: "AuthGroup" } as const;

export class GetSessions extends UiHttpApi.QueryService<GetSessions>()("tinyburg/GetSessions", {
    ...endpoint,
    endpoint: "sessions",
    staleTime: 0,
}) {}

export class GetLinkedAccounts extends UiHttpApi.QueryService<GetLinkedAccounts>()("tinyburg/GetLinkedAccounts", {
    ...endpoint,
    endpoint: "accounts",
    staleTime: 0,
}) {}

// COMMANDS

// Neither revoke names the sessions in `invalidates`, which would refetch them
// whatever the answer was. One that took this browser's own session with it
// leaves a list nobody here is allowed to read any more, so `SucceededRevoke`
// decides.

export class RevokeSession extends UiHttpApi.CommandService<RevokeSession>()("tinyburg/RevokeSession", {
    ...endpoint,
    endpoint: "revokeSession",
    runGroup: ["params"],
}) {}

export class RevokeSessions extends UiHttpApi.CommandService<RevokeSessions>()("tinyburg/RevokeSessions", {
    ...endpoint,
    endpoint: "revokeSessions",
}) {}

const RefetchSessions = Command.make("RefetchSessions", {}, () => GetSessions.invalidate());

export class Unlink extends UiHttpApi.CommandService<Unlink>()("tinyburg/Unlink", {
    ...endpoint,
    endpoint: "unlinkAccount",
    runGroup: ["params"],
    invalidates: () => [GetLinkedAccounts],
}) {}

// COMPONENT

const AccountPageModel = S.Struct({ notice: S.NullOr(S.String), problem: S.NullOr(S.String) });
type AccountPageModel = typeof AccountPageModel.Type;

export const AccountPageMessage = UiSchema.TaggedEnum({
    ClickedRevokeSession: { sessionId: S.String },
    ClickedRevokeSessions: { scope: S.Literals(["others", "all"]) },
    SucceededRevoke: { revoked: S.Number, signedOut: S.Boolean },
    ClickedUnlink: { provider: OAuthAccount.fields.provider, providerAccountId: S.String },
    SucceededUnlink: {},
    FailedAction: { problem: S.Literals(["actionFailed", "lastSignInMethod"]) },

    /** The session ended somewhere else while this page was open. */
    FoundSignedOut: {},
});

const AccountPageDef = Html.component({
    name: "AccountPage",
    props: S.Struct({
        language: Language,
        user: User.json,
        link: S.UndefinedOr(S.String),
        error: S.UndefinedOr(S.String),
    }),
    model: AccountPageModel,
    message: AccountPageMessage,
    queries: {
        sessions: { query: GetSessions, args: () => ({}), onChange: onSignedOut(AccountPageMessage.FoundSignedOut) },
        accounts: {
            query: GetLinkedAccounts,
            args: () => ({}),
            onChange: onSignedOut(AccountPageMessage.FoundSignedOut),
        },
    },
});

/**
 * Connecting another provider is a server round trip that lands back here with
 * its outcome in the url, so the page opens saying how it went.
 */
const opening = (
    { notices, problems }: AccountMessages,
    link: string | undefined,
    error: string | undefined
): AccountPageModel => {
    const nothing: AccountPageModel = { notice: null, problem: null };

    // The callback sets `error` when connecting fell over and `link` when it
    // got far enough to have an outcome, never both.
    return error !== undefined
        ? Match.value(classifyOAuthError(error)).pipe(
              Match.when("denied", () => ({ ...nothing, notice: notices.linkCancelled })),
              Match.when("expired", () => ({ ...nothing, problem: problems.linkExpired })),
              Match.when("failed", () => ({ ...nothing, problem: problems.linkFailed })),
              Match.exhaustive
          )
        : Match.value(link).pipe(
              Match.when("linked", () => ({ ...nothing, notice: notices.connected })),
              Match.when("alreadyLinked", () => ({ ...nothing, notice: notices.alreadyConnected })),
              Match.when("taken", () => ({ ...nothing, problem: problems.accountTaken })),
              Match.orElse(() => nothing)
          );
};

/** Starting an action clears whatever the last one had to say about itself. */
const starting = AccountPageDef.update(($) => $.evolve({ notice: null, problem: null }));

/** What either revoke comes to. */
const settledRevoke = Command.match({
    onSuccess: (answer: { readonly revoked: number; readonly signedOut: boolean }) =>
        AccountPageMessage.SucceededRevoke(answer),
    onFailure: (error: { readonly _tag: string }) =>
        error._tag === "Unauthorized"
            ? AccountPageMessage.FoundSignedOut()
            : AccountPageMessage.FailedAction({ problem: "actionFailed" }),
});

const clickedRevokeSession = AccountPageDef.update("ClickedRevokeSession", ($, { sessionId }) =>
    $.combine(starting).run(RevokeSession.make({ params: { sessionId } }).pipe(settledRevoke))
);

const clickedRevokeSessions = AccountPageDef.update("ClickedRevokeSessions", ($, { scope }) =>
    $.combine(starting).run(RevokeSessions.make({ query: { scope } }).pipe(settledRevoke))
);

const clickedUnlink = AccountPageDef.update("ClickedUnlink", ($, { provider, providerAccountId }) =>
    $.combine(starting).run(
        Unlink.make({ params: { provider, providerAccountId } }).pipe(
            Command.match({
                onSuccess: () => AccountPageMessage.SucceededUnlink(),
                onFailure: (error) =>
                    error._tag === "Unauthorized"
                        ? AccountPageMessage.FoundSignedOut()
                        : AccountPageMessage.FailedAction({
                              // The server refuses to remove the last way in; the
                              // button is disabled for it, but a stale page can
                              // still ask.
                              problem: error._tag === "Conflict" ? "lastSignInMethod" : "actionFailed",
                          }),
            })
        )
    )
);

// VIEW

/**
 * A user agent string is not for reading, so the list shows the two things a
 * visitor actually recognises a session by. Anything unfamiliar keeps its raw
 * string rather than being guessed at and named wrongly.
 */
const describeUserAgent = (msgs: AccountMessages, userAgent: string): string => {
    const browser = /\bEdg\//.test(userAgent)
        ? "Edge"
        : /\bOPR\/|\bOpera\b/.test(userAgent)
          ? "Opera"
          : /\bFirefox\//.test(userAgent)
            ? "Firefox"
            : /\bChrome\/|\bCriOS\//.test(userAgent)
              ? "Chrome"
              : /\bSafari\//.test(userAgent)
                ? "Safari"
                : undefined;

    const platform = /\biPhone\b/.test(userAgent)
        ? "iPhone"
        : /\biPad\b/.test(userAgent)
          ? "iPad"
          : /\bAndroid\b/.test(userAgent)
            ? "Android"
            : /\bMac OS X\b|\bMacintosh\b/.test(userAgent)
              ? "macOS"
              : /\bWindows\b/.test(userAgent)
                ? "Windows"
                : /\bLinux\b/.test(userAgent)
                  ? "Linux"
                  : undefined;

    if (browser !== undefined && platform !== undefined) return msgs.deviceOn(browser, platform);
    return browser ?? platform ?? userAgent;
};

const sessionRow = AccountPageDef.fragment((h, msgs: AccountMessages, session: SessionSummary, asOf: DateTime.Utc) => {
    const { language } = h.props;
    const busy = h.isRunning(RevokeSession, { params: { sessionId: session.id } });
    const name = Option.match(session.userAgent, {
        onSome: (userAgent) => describeUserAgent(msgs, userAgent),
        onNone: () => msgs.unknownDevice,
    });

    return h.div
        .key(session.id)
        .class(
            session.current
                ? "border-sky-blue bg-sky-light/20 flex flex-wrap items-center gap-3 rounded-lg border-2 p-4"
                : "flex flex-wrap items-center gap-3 rounded-lg border-2 border-gray-300 bg-white p-4"
        )
        .children(
            h.div.class("min-w-0 flex-1").children(
                h.div
                    .class("flex flex-wrap items-center gap-2")
                    .children(
                        h.span.class("font-mono text-xl wrap-break-word text-gray-800").children(name),
                        session.current &&
                            h.span
                                .class("font-pixel bg-sky-dark rounded px-2 py-1 text-[0.5rem] text-white")
                                .children(msgs.thisDevice)
                    ),
                h.div.class("font-mono text-base text-gray-500").children(
                    msgs.lastActive(relativeTime(language, asOf, session.lastSeenAt)),
                    Option.match(session.ip, {
                        onSome: (ip) => ` · ${ip}`,
                        onNone: () => null,
                    })
                ),
                h.div
                    .class("font-mono text-base text-gray-500")
                    .children(msgs.signedInOn(longDate(language, session.createdAt)))
            ),
            h.button
                .class(dangerButton)
                .attrs({ type: "button", title: session.current ? msgs.signOutThisBrowser : msgs.signOutOf(name) })
                .disabled(busy)
                .on("click", AccountPageMessage.ClickedRevokeSession({ sessionId: session.id }))
                .children(busy ? "..." : msgs.signOut)
        );
});

const sessionsSection = AccountPageDef.fragment((h, msgs: AccountMessages) => {
    const { sessions } = h.queries;
    const busy = h.isRunning(RevokeSession) || h.isRunning(RevokeSessions) || h.isRunning(Unlink);

    // A failed refetch leaves up the list it could not replace.
    const held = AsyncResult.isFailure(sessions)
        ? sessions.previousSuccess
        : Option.liftPredicate(sessions, AsyncResult.isSuccess);

    // "2 hours ago" is as of when the list landed, which its answer carries:
    // a view is not allowed to reach for the time itself.
    const list = ({ timestamp, value: sessions }: AsyncResult.Success<ReadonlyArray<SessionSummary>, unknown>) => {
        const asOf = DateTime.makeUnsafe(timestamp);
        const others = sessions.filter((session) => !session.current).length;

        return h.div.class("flex flex-col gap-4").children(
            sessions.map((session) => sessionRow(h, msgs, session, asOf)),
            h.div.class("flex flex-wrap gap-3 pt-2").children(
                h.button
                    .class(quietButton)
                    .attr("type", "button")
                    .disabled(others === 0 || busy)
                    .on("click", AccountPageMessage.ClickedRevokeSessions({ scope: "others" }))
                    .children(others === 0 ? msgs.noOtherSessions : msgs.signOutOthers(others)),
                h.button
                    .class(quietButton)
                    .attr("type", "button")
                    .disabled(busy)
                    .on("click", AccountPageMessage.ClickedRevokeSessions({ scope: "all" }))
                    .children(msgs.signOutEverywhere)
            )
        );
    };

    return h.section.class(card).children(
        h.h2.class("font-pixel mb-2 text-lg text-gray-800").children(msgs.sessionsHeading),
        h.p.class("font-mono mb-6 text-lg text-gray-500").children(msgs.sessionsBody),
        Option.match(held, {
            onSome: list,
            onNone: () =>
                AsyncResult.isFailure(sessions)
                    ? h.p.class("font-mono text-xl text-red-700").children(msgs.loadFailed)
                    : h.p.class("font-mono text-xl text-gray-600").children(msgs.loadingSessions),
        })
    );
});

/** The server-owned start of the oauth round trip that connects one more provider. */
const linkHref = (provider: OAuthProviderName): string => `/auth/${provider}/link`;

const providerIcon = <M>(h: Html.H<M>, provider: OAuthProviderName) =>
    provider === "discord" ? discordIcon(h, "text-discord h-6 w-6 shrink-0") : googleIcon(h, "h-6 w-6 shrink-0");

const providerLabel = (provider: OAuthProviderName): string => (provider === "discord" ? "Discord" : "Google");

const linkedRow = AccountPageDef.fragment((h, msgs: AccountMessages, account: LinkedAccount, last: boolean) => {
    const { provider, providerAccountId } = account;
    const busy = h.isRunning(Unlink, { params: { provider, providerAccountId } });
    const detail = Option.orElse(account.email, () => account.displayName);

    return h.div
        .key(`${provider}:${providerAccountId}`)
        .class("flex flex-wrap items-center gap-3 rounded-lg border-2 border-gray-300 bg-white px-4 py-3")
        .children(
            providerIcon(h, provider),
            h.div.class("min-w-0 flex-1").children(
                h.div.class("font-mono text-xl text-gray-800").children(providerLabel(provider)),
                Option.match(detail, {
                    onSome: (value) => h.div.class("font-mono text-base wrap-break-word text-gray-500").children(value),
                    onNone: () => null,
                })
            ),
            // The last way in cannot be removed: doing so would lock the
            // account for good, so the button says why instead of failing.
            h.button
                .class(dangerButton)
                .attrs({
                    type: "button",
                    title: last ? msgs.lastMethodTitle : msgs.disconnectProvider(providerLabel(provider)),
                })
                .disabled(busy || last)
                .on("click", AccountPageMessage.ClickedUnlink({ provider, providerAccountId }))
                .children(busy ? "..." : msgs.disconnect)
        );
});

const connectRow = <M>(h: Html.H<M>, msgs: AccountMessages, provider: OAuthProviderName) =>
    h.a
        .class(
            "shadow-pixel hover:shadow-pixel-hover hover:border-sky-blue flex items-center gap-3 rounded-lg border-2 border-gray-300 bg-white px-4 py-3 no-underline transition-all hover:-translate-x-0.5 hover:-translate-y-0.5"
        )
        .attrs({ href: linkHref(provider), rel: "external" })
        .children(
            providerIcon(h, provider),
            h.span.class("font-mono text-xl text-gray-800").children(providerLabel(provider)),
            h.span.class("font-pixel ml-auto shrink-0 text-[0.6rem] text-gray-500").children(msgs.connect)
        );

const ALL_PROVIDERS: ReadonlyArray<OAuthProviderName> = ["google", "discord"];

const accountsSection = AccountPageDef.fragment((h, msgs: AccountMessages) => {
    const { accounts } = h.queries;

    const list = (accounts: ReadonlyArray<LinkedAccount>) => {
        const linked = new Set(accounts.map((account) => account.provider));
        const unlinked = ALL_PROVIDERS.filter((provider) => !linked.has(provider));

        return h.div.class("flex flex-col gap-4").children(
            accounts.map((account) => linkedRow(h, msgs, account, accounts.length === 1)),
            unlinked.map((provider) => connectRow(h, msgs, provider))
        );
    };

    return h.section.class(card).children(
        h.h2.class("font-pixel mb-2 text-lg text-gray-800").children(msgs.methodsHeading),
        h.p.class("font-mono mb-6 text-lg text-gray-500").children(msgs.methodsBody),
        Option.match(AsyncResult.value(accounts), {
            onSome: list,
            onNone: () =>
                AsyncResult.isFailure(accounts)
                    ? h.p.class("font-mono text-xl text-red-700").children(msgs.loadFailed)
                    : h.p.class("font-mono text-xl text-gray-600").children(msgs.loading),
        })
    );
});

export const AccountPageNoDeps = AccountPageDef.make({
    init: ($) => opening(messagesFor($.props.language).account, $.props.link, $.props.error),
    update: {
        ClickedRevokeSession: clickedRevokeSession,
        ClickedRevokeSessions: clickedRevokeSessions,
        SucceededRevoke: ($, { revoked, signedOut }) =>
            signedOut
                ? $.run(leaveSession)
                : $.evolve({ notice: messagesFor($.props.language).account.signedOutSessions(revoked) }).run(
                      RefetchSessions.make().pipe(Command.asNoop)
                  ),

        ClickedUnlink: clickedUnlink,
        SucceededUnlink: ($) => $.evolve({ notice: messagesFor($.props.language).account.notices.disconnected }),

        FailedAction: ($, { problem }) =>
            $.evolve({ problem: messagesFor($.props.language).account.problems[problem] }),
        FoundSignedOut: ($) => $.run(leaveSession),
    },
    view: (h, { notice, problem }) => {
        const msgs = messagesFor(h.props.language).account;

        return h.div
            .class("relative z-10 flex min-h-screen flex-col items-center p-8 pt-24")
            .children(
                appBackLink(h, "/towers/@me", msgs.backToTowers),
                h.div
                    .class("flex w-full max-w-2xl flex-col gap-6")
                    .children(
                        h.h1
                            .class("font-pixel text-dark-blue text-lg")
                            .children(msgs.heading(h.props.user.displayName)),
                        notice !== null && banner(h, "notice", notice),
                        problem !== null && banner(h, "problem", problem),
                        sessionsSection(h, msgs),
                        accountsSection(h, msgs)
                    )
            );
    },
});

export const AccountPage = AccountPageNoDeps.pipe(
    Component.provide(
        Layer.mergeAll(
            GetSessions.layer,
            GetLinkedAccounts.layer,
            RevokeSession.layer,
            RevokeSessions.layer,
            Unlink.layer
        ).pipe(Layer.provide(Auth.layer))
    )
);
