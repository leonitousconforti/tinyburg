import { Duration, Effect, Layer, Option, Schema as S } from "effect";
import { HttpApiClientError } from "effect/http-api";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, Query, UiHttpApi, UiSchema, UiStruct } from "effect/ui";
import { Html } from "effect/ui/html";

import type { AdminMessages, SharedMessages } from "../messages/types.ts";

import { banner, card, dangerButton, primaryButton, quietButton, smallButton } from "@tinyburg/shared-ui/Chrome";
import { Language } from "@tinyburg/shared-ui/Internationalization";
import { onSignedOut } from "@tinyburg/shared-ui/Requests";

import { ApiKey } from "../../domain/model.ts";
import { SelfServiceApi } from "../../shared/api.ts";
import { type CatalogGame, GetScopes, Self } from "../backend.ts";
import { messagesFor } from "../messages/index.ts";
import { descriptionsOf, scopeChip, scopePicker, toggleScope } from "../scopePicker.ts";

type Key = typeof ApiKey.json.Type;

// QUERIES

const listKeys = UiHttpApi.schemas({ api: SelfServiceApi, group: "AdminGroup", endpoint: "listKeys" });

/**
 * Every key the proxy has issued, or `null` when the session needs the
 * step-up. Asking for them is also how the page finds out.
 *
 * The refusal is an answer here and not a failure, because a failed read leaves
 * the keys last read in the cache and this one has to replace them.
 */
export class GetAdminKeys extends Query.Service<GetAdminKeys>()("authproxy/GetAdminKeys", {
    success: S.NullOr(listKeys.success),
    error: listKeys.error,
    staleTime: 0,
}) {
    static readonly layer = this.toLayer(
        Effect.map(
            Self,
            (self) => () =>
                self.AdminGroup.listKeys().pipe(
                    Effect.catchTag("Forbidden", () => Effect.succeed(null)),
                    HttpApiClientError.wrap
                )
        )
    );
}

// COMMANDS

// The args name the key as a plain string where the api asks for a uuid: the
// list also holds the two seeded keys, which are not uuids, and asking whether
// a row is running encodes its args. An action on a seeded key fails when the
// request is made.

const action = {
    api: SelfServiceApi,
    client: Self,
    group: "AdminGroup",
    runGroup: ["key"],
    invalidates: () => [GetAdminKeys],
} as const;

export class SetKeyScopes extends UiHttpApi.CommandService<SetKeyScopes>()("authproxy/admin/SetKeyScopes", {
    ...action,
    endpoint: "scopes",
    args: { key: S.String, scopes: S.Array(S.String) },
    request: ({ key, scopes }) => ({ params: { key }, payload: { scopes } }),
}) {}

export class SetKeyRateLimit extends UiHttpApi.CommandService<SetKeyRateLimit>()("authproxy/admin/SetKeyRateLimit", {
    ...action,
    endpoint: "rateLimit",
    args: { key: S.String, limit: S.Int, windowSeconds: S.Int },
    request: ({ key, limit, windowSeconds }) => ({
        params: { key },
        payload: { limit, window: Duration.seconds(windowSeconds) },
    }),
}) {}

const keyAction = {
    ...action,
    args: { key: S.String },
    request: ({ key }: { readonly key: string }) => ({ params: { key } }),
} as const;

export class RevokeKey extends UiHttpApi.CommandService<RevokeKey>()("authproxy/admin/RevokeKey", {
    ...keyAction,
    endpoint: "revoke",
}) {}

export class EnableKey extends UiHttpApi.CommandService<EnableKey>()("authproxy/admin/EnableKey", {
    ...keyAction,
    endpoint: "enable",
}) {}

export class DeleteKey extends UiHttpApi.CommandService<DeleteKey>()("authproxy/admin/DeleteKey", {
    ...keyAction,
    endpoint: "deleteKey",
}) {}

/**
 * Puts the step-up answer in place of the keys held. A refused action calls
 * for the same page as a refused read, whatever reading the keys again says.
 */
export class ForgetKeys extends Command.Service<ForgetKeys>()("authproxy/admin/ForgetKeys", {
    invalidates: () => [GetAdminKeys],
    writes: () => [GetAdminKeys.set({}, null)],
}) {
    static readonly layer = this.toLayer(() => Effect.void);
}

// COMPONENT

/**
 * What is being edited, if anything. One value for both editors, so at most one
 * row is open at a time, and for one thing.
 */
const Editor = UiSchema.TaggedEnum({
    // The game tab the scope picker is showing. Empty means the first.
    Scopes: { key: S.String, scopes: S.Array(S.String), scopeTab: S.String },
    RateLimit: { key: S.String, limit: S.String, windowSeconds: S.String },
});
type Editor = typeof Editor.Type;

// The model holds language-independent tags for what happened; the view
// supplies the words from the message catalog.
const AdminPageModel = S.Struct({
    notice: S.NullOr(S.Literals(["saved", "keyDeleted"])),
    problem: S.NullOr(S.Literals(["elevationFailed", "actionFailed", "rateLimitInvalid"])),

    // Deleting takes two clicks: the first arms the button, the second acts.
    armedDelete: S.NullOr(S.String),

    editor: S.NullOr(Editor),
});
type AdminPageModel = typeof AdminPageModel.Type;

export const AdminPageMessage = UiSchema.TaggedEnum({
    ClickedEditScopes: { apiKey: ApiKey.json },
    ToggledScope: { scope: S.String },
    SelectedScopeTab: { game: S.String },
    ClickedEditRateLimit: { apiKey: ApiKey.json },
    UpdatedLimit: { limit: S.String },
    UpdatedWindow: { windowSeconds: S.String },
    ClickedCancelEdit: {},
    SubmittedEdit: {},

    ClickedSetRevoked: { key: S.String, revoked: S.Boolean },
    SucceededUpdate: {},
    ClickedDelete: { key: S.String },
    SucceededDelete: {},
    FailedAction: {},

    /** The admin surface refused the session, which needs the step-up again. */
    FoundForbidden: {},
    /** The session ended somewhere else while this page was open. */
    FoundSignedOut: {},
});

export const AdminPageEvents = UiSchema.TaggedEnum({ SignedOutElsewhere: {} });

const AdminPageDef = Html.component({
    name: "AdminPage",
    // The elevation round trip lands back here with its outcome in the url, so
    // the page opens saying how it went.
    props: S.Struct({ language: Language, error: S.UndefinedOr(S.String) }),
    model: AdminPageModel,
    message: AdminPageMessage,
    events: AdminPageEvents,
    queries: {
        keys: {
            query: GetAdminKeys,
            args: () => ({}),
            onChange: onSignedOut(AdminPageMessage.FoundSignedOut),
        },
        scopes: { query: GetScopes, args: () => ({}) },
    },
});

/** Starting an action clears whatever the last one had to say about itself. */
const starting = AdminPageDef.update(($) => $.evolve({ notice: null, problem: null, armedDelete: null }));

const failed = (error: { readonly _tag: string }) =>
    error._tag === "Unauthorized"
        ? AdminPageMessage.FoundSignedOut()
        : error._tag === "Forbidden"
          ? AdminPageMessage.FoundForbidden()
          : AdminPageMessage.FailedAction();

const updated = Command.match({ onSuccess: () => AdminPageMessage.SucceededUpdate(), onFailure: failed });

const toggledScope = AdminPageDef.update("ToggledScope", ($, { scope }) => {
    const catalog = AsyncResult.getOrElse($.queries.scopes, (): ReadonlyArray<CatalogGame> => []);
    return $.evolve({
        editor: (editor) =>
            editor?._tag === "Scopes"
                ? UiStruct.evolve(editor, { scopes: (scopes) => toggleScope(scopes, scope, catalog) })
                : editor,
    });
});

const isPositiveInt = (value: number): boolean => Number.isInteger(value) && value > 0;

const submittedEdit = AdminPageDef.update("SubmittedEdit", ($) => {
    const { editor } = $.model;
    if (editor === null) return $.model;

    return Editor.match(editor, {
        Scopes: ({ key, scopes }) => $.combine(starting).run(SetKeyScopes.make({ key, scopes }).pipe(updated)),
        RateLimit: (typed) => {
            const limit = Number.parseInt(typed.limit, 10);
            const windowSeconds = Number.parseInt(typed.windowSeconds, 10);
            return isPositiveInt(limit) && isPositiveInt(windowSeconds)
                ? $.combine(starting).run(SetKeyRateLimit.make({ key: typed.key, limit, windowSeconds }).pipe(updated))
                : $.evolve({ problem: "rateLimitInvalid" });
        },
    });
});

// The first click arms the delete; only a second click on the same armed button
// sends the request.
const clickedDelete = AdminPageDef.update("ClickedDelete", ($, { key }) =>
    $.model.armedDelete === key
        ? $.combine(starting).run(
              DeleteKey.make({ key }).pipe(
                  Command.match({ onSuccess: () => AdminPageMessage.SucceededDelete(), onFailure: failed })
              )
          )
        : $.evolve({ armedDelete: key, problem: null })
);

// VIEW

/** Whether an action is running on the row, or on any row when none is given. */
const isBusy = AdminPageDef.fragment(
    (h, row?: { readonly key: string }): boolean =>
        h.isRunning(SetKeyScopes, row) ||
        h.isRunning(SetKeyRateLimit, row) ||
        h.isRunning(RevokeKey, row) ||
        h.isRunning(EnableKey, row) ||
        h.isRunning(DeleteKey, row)
);

/**
 * The step-up is a server round trip, not an api call: the form posts the
 * password to the server, which sends the browser through tinyburg.app to
 * re-authorize with `towers:read`, and the outcome lands back on /admin.
 */
const elevationForm = <M>(h: Html.H<M>, msgs: AdminMessages) =>
    h.section.class(card + " max-w-md").children(
        h.h2.class("font-pixel mb-2 text-lg text-gray-800").children(msgs.stepUpHeading),
        h.p.class("font-mono mb-6 text-lg text-gray-500").children(msgs.stepUpIntro),
        h.form
            .class("flex flex-col gap-4")
            .attrs({ method: "post", action: "/auth/elevate" })
            .children(
                h.input
                    .class(
                        "font-mono focus:border-sky-blue rounded-lg border-2 border-gray-300 bg-white px-3 py-2 text-xl outline-none"
                    )
                    .attrs({
                        type: "password",
                        name: "password",
                        autocomplete: "current-password",
                        required: "",
                        placeholder: msgs.passwordPlaceholder,
                    }),
                h.button.class(primaryButton).attr("type", "submit").children(msgs.elevate)
            )
    );

const scopesEditorView = AdminPageDef.fragment(
    (
        h,
        msgs: AdminMessages,
        shared: SharedMessages,
        editor: Extract<Editor, { readonly _tag: "Scopes" }>,
        catalog: ReadonlyArray<CatalogGame>
    ) =>
        h.div.class("flex flex-col gap-3 rounded-lg border-2 border-gray-200 bg-gray-50 p-3").children(
            // Everything is on offer here: the admin is who grants the writes.
            scopePicker(h, {
                catalog,
                selected: editor.scopes,
                onToggle: (scope) => AdminPageMessage.ToggledScope({ scope }),
                selectable: () => true,
                activeGame: editor.scopeTab,
                onSelectGame: (game) => AdminPageMessage.SelectedScopeTab({ game }),
            }),
            h.div.class("flex gap-2").children(
                h.button
                    .class(primaryButton)
                    .attr("type", "button")
                    .disabled(editor.scopes.length === 0 || isBusy(h))
                    .on("click", AdminPageMessage.SubmittedEdit())
                    .children(msgs.saveScopes),
                h.button
                    .class(quietButton)
                    .attr("type", "button")
                    .on("click", AdminPageMessage.ClickedCancelEdit())
                    .children(shared.cancel)
            )
        )
);

const rateLimitEditorView = AdminPageDef.fragment(
    (h, msgs: AdminMessages, shared: SharedMessages, editor: Extract<Editor, { readonly _tag: "RateLimit" }>) => {
        const field = (label: string, value: string, onInput: (value: string) => typeof AdminPageMessage.Type) =>
            h.label.class("flex items-center gap-2").children(
                h.span.class("font-mono text-lg text-gray-700").children(label),
                h.input
                    .class(
                        "font-mono focus:border-sky-blue w-24 rounded-lg border-2 border-gray-300 bg-white px-2 py-1 text-lg outline-none"
                    )
                    .attrs({ type: "text", inputmode: "numeric" })
                    .value(value)
                    .on("input", ({ value }) => onInput(value))
            );

        return h.div
            .class("flex flex-wrap items-center gap-3 rounded-lg border-2 border-gray-200 bg-gray-50 p-3")
            .children(
                field(msgs.requestsLabel, editor.limit, (limit) => AdminPageMessage.UpdatedLimit({ limit })),
                field(msgs.perSecondsLabel, editor.windowSeconds, (windowSeconds) =>
                    AdminPageMessage.UpdatedWindow({ windowSeconds })
                ),
                h.button
                    .class(primaryButton)
                    .attr("type", "button")
                    .disabled(isBusy(h))
                    .on("click", AdminPageMessage.SubmittedEdit())
                    .children(msgs.saveLimit),
                h.button
                    .class(quietButton)
                    .attr("type", "button")
                    .on("click", AdminPageMessage.ClickedCancelEdit())
                    .children(shared.cancel)
            );
    }
);

const keyRow = AdminPageDef.fragment(
    (
        h,
        msgs: AdminMessages,
        shared: SharedMessages,
        model: AdminPageModel,
        key: Key,
        catalog: ReadonlyArray<CatalogGame>,
        descriptions: ReadonlyMap<string, string>
    ) => {
        const busy = isBusy(h, { key: key.key });
        const armed = model.armedDelete === key.key;
        const editor = model.editor?.key === key.key ? model.editor : null;

        return h.div
            .key(`${key.id}`)
            .class(
                key.revoked
                    ? "flex flex-col gap-3 rounded-lg border-2 border-red-200 bg-red-50/60 p-4"
                    : "flex flex-col gap-3 rounded-lg border-2 border-gray-300 bg-white p-4"
            )
            .children(
                h.div
                    .class("flex flex-wrap items-center gap-2")
                    .children(
                        h.code.class("font-mono min-w-0 flex-1 text-xl break-all text-gray-800").children(key.key),
                        key.revoked &&
                            h.span
                                .class("font-pixel rounded bg-red-700 px-2 py-1 text-[0.5rem] text-white")
                                .children(shared.revokedBadge)
                    ),
                h.p.class("font-mono text-base text-gray-500").children(
                    Option.match(key.ownerSub, {
                        onSome: (sub) => msgs.owner(sub),
                        onNone: () => msgs.noOwner,
                    }),
                    Option.match(key.description, {
                        onSome: (description) => ` · ${description}`,
                        onNone: () => null,
                    }),
                    ` · ${shared.rateLimit(key.rateLimitLimit, Math.round(Duration.toSeconds(key.rateLimitWindow)))}`
                ),
                h.div
                    .class("flex flex-wrap gap-1.5")
                    .children(Array.from(key.scopes, (scope) => scopeChip(h, descriptions, scope))),
                editor?._tag === "Scopes" && scopesEditorView(h, msgs, shared, editor, catalog),
                editor?._tag === "RateLimit" && rateLimitEditorView(h, msgs, shared, editor),
                h.div.class("flex flex-wrap gap-2").children(
                    h.button
                        .class(smallButton)
                        .attr("type", "button")
                        .disabled(busy)
                        .on("click", AdminPageMessage.ClickedEditScopes({ apiKey: key }))
                        .children(msgs.scopesButton),
                    h.button
                        .class(smallButton)
                        .attr("type", "button")
                        .disabled(busy)
                        .on("click", AdminPageMessage.ClickedEditRateLimit({ apiKey: key }))
                        .children(msgs.rateLimitButton),
                    h.button
                        .class(smallButton)
                        .attr("type", "button")
                        .disabled(busy)
                        .on("click", AdminPageMessage.ClickedSetRevoked({ key: key.key, revoked: !key.revoked }))
                        .children(busy ? "..." : key.revoked ? shared.reEnable : shared.revoke),
                    h.button
                        .class(dangerButton)
                        .attr("type", "button")
                        .disabled(busy)
                        .on("click", AdminPageMessage.ClickedDelete({ key: key.key }))
                        .children(busy ? "..." : armed ? shared.reallyDelete : shared.delete)
                )
            );
    }
);

/** Every key, as last read. `undefined` when no read has succeeded yet. */
const keysTable = AdminPageDef.fragment(
    (h, msgs: AdminMessages, shared: SharedMessages, model: AdminPageModel, keys: ReadonlyArray<Key> | undefined) => {
        const catalog = AsyncResult.getOrElse(h.queries.scopes, (): ReadonlyArray<CatalogGame> => []);
        const descriptions = descriptionsOf(catalog);
        const status = (text: string, tone = "text-gray-600") => h.p.class(`font-mono text-xl ${tone}`).children(text);

        return h.section
            .class(card)
            .children(
                h.h2.class("font-pixel mb-2 text-lg text-gray-800").children(msgs.allKeysHeading),
                h.p.class("font-mono mb-6 text-lg text-gray-500").children(msgs.allKeysIntro),
                keys === undefined
                    ? AsyncResult.isFailure(h.queries.keys)
                        ? status(msgs.loadFailed, "text-red-700")
                        : status(msgs.loading)
                    : h.div
                          .class("flex flex-col gap-4")
                          .children(
                              keys.length === 0
                                  ? status(msgs.emptyState)
                                  : keys.map((key) => keyRow(h, msgs, shared, model, key, catalog, descriptions))
                          )
            );
    }
);

export const AdminPageNoDeps = AdminPageDef.make({
    init: ($) => ({
        notice: null,
        problem: $.props.error === undefined ? null : "elevationFailed",
        armedDelete: null,
        editor: null,
    }),
    update: {
        ClickedEditScopes: ($, { apiKey }) =>
            $.evolve({
                editor: Editor.Scopes({ key: apiKey.key, scopes: Array.from(apiKey.scopes), scopeTab: "" }),
            }),
        ToggledScope: toggledScope,
        SelectedScopeTab: ($, { game }) =>
            $.evolve({
                editor: (editor) => (editor?._tag === "Scopes" ? UiStruct.evolve(editor, { scopeTab: game }) : editor),
            }),
        ClickedEditRateLimit: ($, { apiKey }) =>
            $.evolve({
                editor: Editor.RateLimit({
                    key: apiKey.key,
                    limit: `${apiKey.rateLimitLimit}`,
                    windowSeconds: `${Math.round(Duration.toSeconds(apiKey.rateLimitWindow))}`,
                }),
            }),
        UpdatedLimit: ($, { limit }) =>
            $.evolve({
                editor: (editor) => (editor?._tag === "RateLimit" ? UiStruct.evolve(editor, { limit }) : editor),
            }),
        UpdatedWindow: ($, { windowSeconds }) =>
            $.evolve({
                editor: (editor) =>
                    editor?._tag === "RateLimit" ? UiStruct.evolve(editor, { windowSeconds }) : editor,
            }),
        ClickedCancelEdit: ($) => $.evolve({ editor: null }),
        SubmittedEdit: submittedEdit,

        ClickedSetRevoked: ($, { key, revoked }) =>
            $.combine(starting).run(
                revoked ? RevokeKey.make({ key }).pipe(updated) : EnableKey.make({ key }).pipe(updated)
            ),
        SucceededUpdate: ($) => $.evolve({ notice: "saved", editor: null }),
        ClickedDelete: clickedDelete,
        SucceededDelete: ($) => $.evolve({ notice: "keyDeleted" }),
        FailedAction: ($) => $.evolve({ problem: "actionFailed" }),

        FoundForbidden: ($) => $.run(ForgetKeys.make()),
        // App owns the session and the navigation.
        FoundSignedOut: ($) => $.emit(AdminPageEvents.SignedOutElsewhere()),
    },
    view: (h, model) => {
        const { admin: msgs, shared } = messagesFor(h.props.language);
        // The keys last read stay up while they are read again, and when
        // reading them fails.
        const keys = Option.getOrUndefined(AsyncResult.value(h.queries.keys));

        return h.div.class("relative z-10 flex min-h-screen flex-col items-center p-8 pt-24").children(
            h.div.class("flex w-full max-w-3xl flex-col gap-6").children(
                h.div.class("flex flex-wrap items-center justify-between gap-3").children(
                    h.h1.class("font-pixel text-dark-blue text-lg").children(msgs.heading),
                    h.a
                        .class(quietButton + " no-underline")
                        .attr("href", "/keys")
                        .children(msgs.yourKeysLink)
                ),
                model.notice !== null && banner(h, "notice", msgs.notices[model.notice]),
                model.problem !== null && banner(h, "problem", msgs.problems[model.problem]),
                keys === null ? elevationForm(h, msgs) : keysTable(h, msgs, shared, model, keys)
            )
        );
    },
});

export const AdminPage = AdminPageNoDeps.pipe(
    Component.provide(
        Layer.mergeAll(
            GetAdminKeys.layer,
            GetScopes.layer,
            SetKeyScopes.layer,
            SetKeyRateLimit.layer,
            RevokeKey.layer,
            EnableKey.layer,
            DeleteKey.layer,
            ForgetKeys.layer
        ).pipe(Layer.provide(Self.layer))
    )
);
