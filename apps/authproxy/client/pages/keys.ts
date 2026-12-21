import { Duration, Effect, Layer, Option, Schema as S } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, UiHttpApi, UiSchema, UiStruct } from "effect/ui";
import { Html } from "effect/ui/html";

import type { ApiKey } from "../../domain/model.ts";
import type { KeysMessages, SharedMessages } from "../messages/types.ts";

import { banner, card, dangerButton, primaryButton, quietButton, smallButton } from "@tinyburg/shared-ui/Chrome";
import { Language, longDate } from "@tinyburg/shared-ui/Internationalization";
import { onSignedOut } from "@tinyburg/shared-ui/Requests";

import { SelfServiceApi } from "../../shared/api.ts";
import { MAX_KEYS_PER_USER } from "../../shared/policy.ts";
import { type CatalogGame, GetScopes, Self } from "../backend.ts";
import { messagesFor } from "../messages/index.ts";
import { descriptionsOf, scopeChip, scopePicker, toggleScope } from "../scopePicker.ts";

/**
 * One key as /self/keys lists it: the same API key model the proxy's
 * authorization middleware reads, minus nothing, because the key belongs to
 * the person looking at it.
 */
type Key = typeof ApiKey.json.Type;

// QUERIES

const endpoint = { api: SelfServiceApi, client: Self, group: "SelfServiceGroup" } as const;

/** The visitor's keys. Stale at once: what is held shows while every visit fetches it again. */
export class GetKeys extends UiHttpApi.QueryService<GetKeys>()("authproxy/GetKeys", {
    ...endpoint,
    endpoint: "listKeys",
    staleTime: 0,
}) {}

// COMMANDS

export class CreateKey extends UiHttpApi.CommandService<CreateKey>()("authproxy/CreateKey", {
    ...endpoint,
    endpoint: "createKey",
    invalidates: () => [GetKeys],
}) {}

// Grouped by the key they act on, so only its own row says it is busy.
const rowAction = { ...endpoint, runGroup: ["params"], invalidates: () => [GetKeys] } as const;

export class RotateKey extends UiHttpApi.CommandService<RotateKey>()("authproxy/RotateKey", {
    ...rowAction,
    endpoint: "rotateKey",
}) {}

export class RevokeKey extends UiHttpApi.CommandService<RevokeKey>()("authproxy/RevokeKey", {
    ...rowAction,
    endpoint: "revokeKey",
}) {}

export class EnableKey extends UiHttpApi.CommandService<EnableKey>()("authproxy/EnableKey", {
    ...rowAction,
    endpoint: "enableKey",
}) {}

export class DeleteKey extends UiHttpApi.CommandService<DeleteKey>()("authproxy/DeleteKey", {
    ...rowAction,
    endpoint: "deleteKey",
}) {}

// COMPONENT

// The model holds language-independent tags for what happened; the view
// supplies the words from the message catalog.
const KeysNotice = S.Literals(["copied", "created", "rotated", "revoked", "reEnabled", "deleted"]);
const KeysProblem = S.Literals(["actionFailed", "createRefused", "clipboardFailed"]);
type KeysProblem = typeof KeysProblem.Type;

const KeysPageModel = S.Struct({
    notice: S.NullOr(KeysNotice),
    problem: S.NullOr(KeysProblem),

    // Keys minted in this sitting. A key is shown in full the once, right
    // after it is created or rotated; every later look at it is masked, and
    // leaving and coming back counts as one. Keys and not row ids: a row keeps
    // its id through a rotation, so its old key would show until the refetch.
    justMinted: S.Array(S.String),

    // Deleting takes two clicks: the first arms the button, the second acts.
    armedDelete: S.NullOr(S.String),

    form: S.Struct({
        open: S.Boolean,
        scopes: S.Array(S.String),
        description: S.String,
        // The game tab the scope picker is showing. Empty means the first.
        scopeTab: S.String,
    }),
});
type KeysPageModel = typeof KeysPageModel.Type;

const closedForm: KeysPageModel["form"] = { open: false, scopes: [], description: "", scopeTab: "" };

export const KeysPageMessage = UiSchema.TaggedEnum({
    ClickedOpenCreate: {},
    ClickedCancelCreate: {},
    ToggledScope: { scope: S.String },
    SelectedScopeTab: { game: S.String },
    ChangedDescription: { value: S.String },
    SubmittedCreate: {},
    SucceededCreate: { key: S.String },

    ClickedRotate: { key: S.String },
    SucceededRotate: { key: S.String },

    ClickedSetRevoked: { key: S.String, revoked: S.Boolean },
    /** `revoked` is what the server answered with, not what was asked of it. */
    SucceededSetRevoked: { revoked: S.Boolean },

    ClickedDelete: { key: S.String },
    SucceededDelete: {},

    ClickedCopy: { key: S.String },
    SucceededCopy: {},

    FailedAction: { problem: KeysProblem },

    /** The session ended somewhere else while this page was open. */
    FoundSignedOut: {},
});

export const KeysPageEvents = UiSchema.TaggedEnum({ SignedOutElsewhere: {} });

const CopyKey = Command.make("CopyKey", { args: { key: S.String } }, ({ key }) =>
    Effect.tryPromise({
        try: () => navigator.clipboard.writeText(key),
        catch: () => KeysPageMessage.FailedAction({ problem: "clipboardFailed" }),
    }).pipe(
        Effect.match({
            onSuccess: () => KeysPageMessage.SucceededCopy(),
            onFailure: (failure) => failure,
        })
    )
);

const KeysPageDef = Html.component({
    name: "KeysPage",
    props: S.Struct({ language: Language, displayName: S.Option(S.String) }),
    model: KeysPageModel,
    message: KeysPageMessage,
    events: KeysPageEvents,
    queries: {
        keys: {
            query: GetKeys,
            args: () => ({}),
            onChange: onSignedOut(KeysPageMessage.FoundSignedOut),
        },
        scopes: { query: GetScopes, args: () => ({}) },
    },
});

/** Starting an action clears whatever the last one had to say about itself. */
const starting = KeysPageDef.update(($) => $.evolve({ notice: null, problem: null, armedDelete: null }));

const failed = (error: { readonly _tag: string }) =>
    error._tag === "Unauthorized"
        ? KeysPageMessage.FoundSignedOut()
        : KeysPageMessage.FailedAction({ problem: "actionFailed" });

const submittedCreate = KeysPageDef.update("SubmittedCreate", ($) => {
    const { description, scopes } = $.model.form;
    const trimmed = description.trim();
    return $.combine(starting).run(
        CreateKey.make({
            payload: { scopes, description: trimmed === "" ? Option.none() : Option.some(trimmed) },
        }).pipe(
            Command.match({
                onSuccess: ({ key }) => KeysPageMessage.SucceededCreate({ key }),
                onFailure: (error) =>
                    error._tag === "BadRequest"
                        ? KeysPageMessage.FailedAction({ problem: "createRefused" })
                        : failed(error),
            })
        )
    );
});

const clickedRotate = KeysPageDef.update("ClickedRotate", ($, { key }) =>
    $.combine(starting).run(
        RotateKey.make({ params: { key } }).pipe(
            Command.match({ onSuccess: ({ key }) => KeysPageMessage.SucceededRotate({ key }), onFailure: failed })
        )
    )
);

const settledRevoked = Command.match({
    onSuccess: ({ revoked }: Key) => KeysPageMessage.SucceededSetRevoked({ revoked }),
    onFailure: failed,
});

const clickedSetRevoked = KeysPageDef.update("ClickedSetRevoked", ($, { key, revoked }) => {
    const row = { params: { key } };
    return $.combine(starting).run(
        revoked ? RevokeKey.make(row).pipe(settledRevoked) : EnableKey.make(row).pipe(settledRevoked)
    );
});

// The first click arms the delete; only a second click on the same
// armed button sends the request.
const clickedDelete = KeysPageDef.update("ClickedDelete", ($, { key }) =>
    $.model.armedDelete === key
        ? $.combine(starting).run(
              DeleteKey.make({ params: { key } }).pipe(
                  Command.match({ onSuccess: () => KeysPageMessage.SucceededDelete(), onFailure: failed })
              )
          )
        : $.evolve({ armedDelete: key, problem: null })
);

// VIEW

const maskKey = (key: string): string => `${key.slice(0, 8)}-····-····-····-············`;

const problemText = (msgs: KeysMessages, problem: KeysProblem): string =>
    problem === "createRefused" ? msgs.problems.createRefused(MAX_KEYS_PER_USER) : msgs.problems[problem];

/** Whether a request about this key is under way. */
const isBusy = KeysPageDef.fragment((h, key: string): boolean =>
    [RotateKey, RevokeKey, EnableKey, DeleteKey].some((command) => h.isRunning(command, { params: { key } }))
);

const keyRow = KeysPageDef.fragment(
    (
        h,
        msgs: KeysMessages,
        shared: SharedMessages,
        model: KeysPageModel,
        key: Key,
        descriptions: ReadonlyMap<string, string>
    ) => {
        const { language } = h.props;
        const busy = isBusy(h, key.key);
        const minted = model.justMinted.includes(key.key);
        const armed = model.armedDelete === key.key;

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
                        h.code
                            .class("font-code min-w-0 flex-1 text-lg break-all text-gray-800")
                            .children(minted ? key.key : maskKey(key.key)),
                        key.revoked &&
                            h.span
                                .class("font-pixel rounded bg-red-700 px-2 py-1 text-[0.5rem] text-white")
                                .children(key.revokedByAdmin ? shared.revokedByAdminBadge : shared.revokedBadge)
                    ),
                Option.match(key.description, {
                    onSome: (description) => h.p.class("font-mono text-lg text-gray-600").children(description),
                    onNone: () => null,
                }),
                h.div
                    .class("flex flex-wrap gap-1.5")
                    .children(Array.from(key.scopes, (scope) => scopeChip(h, descriptions, scope))),
                h.p
                    .class("font-mono text-base text-gray-500")
                    .children(
                        `${msgs.createdLastUsed(longDate(language, key.createdAt), longDate(language, key.lastUsedAt))} · ` +
                            shared.rateLimit(key.rateLimitLimit, Math.round(Duration.toSeconds(key.rateLimitWindow)))
                    ),
                h.div.class("flex flex-wrap gap-2").children(
                    h.button
                        .class(smallButton)
                        .attr("type", "button")
                        .on("click", KeysPageMessage.ClickedCopy({ key: key.key }))
                        .children(msgs.copy),
                    // The owner can neither undo an admin's revoke nor swap the key.
                    !key.revokedByAdmin && [
                        h.button
                            .class(smallButton)
                            .attrs({ type: "button", title: msgs.rotateTitle })
                            .disabled(busy)
                            .on("click", KeysPageMessage.ClickedRotate({ key: key.key }))
                            .children(busy ? "..." : msgs.rotate),
                        h.button
                            .class(smallButton)
                            .attr("type", "button")
                            .disabled(busy)
                            .on("click", KeysPageMessage.ClickedSetRevoked({ key: key.key, revoked: !key.revoked }))
                            .children(busy ? "..." : key.revoked ? shared.reEnable : shared.revoke),
                        h.button
                            .class(dangerButton)
                            .attr("type", "button")
                            .disabled(busy)
                            .on("click", KeysPageMessage.ClickedDelete({ key: key.key }))
                            .children(busy ? "..." : armed ? shared.reallyDelete : shared.delete),
                    ]
                )
            );
    }
);

const createForm = KeysPageDef.fragment(
    (
        h,
        msgs: KeysMessages,
        shared: SharedMessages,
        form: KeysPageModel["form"],
        catalog: ReadonlyArray<CatalogGame>
    ) => {
        const creating = h.isRunning(CreateKey);

        return h.div.class("flex flex-col gap-4").children(
            h.label.class("flex flex-col gap-1").children(
                h.span.class("font-pixel text-[0.55rem] text-gray-600").children(msgs.descriptionLabel),
                h.input
                    .class(
                        "font-mono focus:border-sky-blue rounded-lg border-2 border-gray-300 bg-white px-3 py-2 text-xl outline-none"
                    )
                    .attrs({ type: "text", placeholder: msgs.descriptionPlaceholder })
                    .value(form.description)
                    .on("input", ({ value }) => KeysPageMessage.ChangedDescription({ value }))
            ),
            h.p.class("font-pixel text-[0.55rem] text-gray-600").children(msgs.readOnlyScopesLabel),
            // The whole tree, with only the reads on offer: the writes are
            // listed dimmed so a visitor can see what they would have to ask
            // for, and the note below says where.
            scopePicker(h, {
                catalog,
                selected: form.scopes,
                onToggle: (scope) => KeysPageMessage.ToggledScope({ scope }),
                selectable: (node) => node.selfServe,
                activeGame: form.scopeTab,
                onSelectGame: (game) => KeysPageMessage.SelectedScopeTab({ game }),
            }),
            h.p.class("font-pixel text-[0.55rem] text-gray-600").children(msgs.writeScopesNote),
            h.div.class("flex flex-wrap gap-3").children(
                h.button
                    .class(primaryButton)
                    .attr("type", "button")
                    .disabled(form.scopes.length === 0 || creating)
                    .on("click", KeysPageMessage.SubmittedCreate())
                    .children(creating ? "..." : msgs.createKey),
                h.button
                    .class(quietButton)
                    .attr("type", "button")
                    .disabled(creating)
                    .on("click", KeysPageMessage.ClickedCancelCreate())
                    .children(shared.cancel)
            )
        );
    }
);

const keysSection = KeysPageDef.fragment((h, msgs: KeysMessages, shared: SharedMessages, model: KeysPageModel) => {
    // Until the catalog lands - or if it never does - chips show bare names
    // and the create form offers nothing to tick, which is the honest state.
    const catalog = AsyncResult.getOrElse(h.queries.scopes, (): ReadonlyArray<CatalogGame> => []);
    const descriptions = descriptionsOf(catalog);
    const list = (keys: ReadonlyArray<Key>) =>
        h.div.class("flex flex-col gap-4").children(
            keys.length === 0
                ? h.p.class("font-mono text-xl text-gray-600").children(msgs.emptyState)
                : keys.map((key) => keyRow(h, msgs, shared, model, key, descriptions)),
            model.form.open
                ? createForm(h, msgs, shared, model.form, catalog)
                : h.div(
                      h.button
                          .class(primaryButton)
                          .attrs({
                              type: "button",
                              title:
                                  keys.length >= MAX_KEYS_PER_USER
                                      ? msgs.maxKeysTitle(MAX_KEYS_PER_USER)
                                      : msgs.provisionTitle,
                          })
                          .disabled(keys.length >= MAX_KEYS_PER_USER)
                          .on("click", KeysPageMessage.ClickedOpenCreate())
                          .children(msgs.newKey)
                  )
        );

    return h.section.class(card).children(
        h.h2.class("font-pixel mb-2 text-lg text-gray-800").children(msgs.sectionHeading),
        h.p.class("font-mono mb-6 text-lg text-gray-500").children(msgs.sectionIntro),
        // The keys last read stay up while they are refetched, and when
        // refetching them fails.
        Option.match(AsyncResult.value(h.queries.keys), {
            onSome: list,
            onNone: () =>
                AsyncResult.isFailure(h.queries.keys)
                    ? h.p.class("font-mono text-xl text-red-700").children(msgs.loadFailed)
                    : h.p.class("font-mono text-xl text-gray-600").children(msgs.loading),
        })
    );
});

export const KeysPageNoDeps = KeysPageDef.make({
    init: () => ({ notice: null, problem: null, justMinted: [], armedDelete: null, form: closedForm }),
    update: {
        ClickedOpenCreate: ($) => $.combine(starting, ($) => $.evolve({ form: { ...closedForm, open: true } })),
        ClickedCancelCreate: ($) => $.evolve({ form: closedForm }),
        ToggledScope: ($, { scope }) => {
            const catalog = AsyncResult.getOrElse($.queries.scopes, () => []);
            return $.evolve({ form: UiStruct.evolve({ scopes: (held) => toggleScope(held, scope, catalog) }) });
        },
        SelectedScopeTab: ($, { game }) => $.evolve({ form: UiStruct.evolve({ scopeTab: game }) }),
        ChangedDescription: ($, { value }) => $.evolve({ form: UiStruct.evolve({ description: value }) }),
        SubmittedCreate: submittedCreate,

        // A fresh credential is the one moment the full key matters, so it
        // arrives unmasked. Every later look at the row is masked.
        SucceededCreate: ($, { key }) =>
            $.evolve({ form: closedForm, notice: "created", justMinted: (minted) => [...minted, key] }),

        ClickedRotate: clickedRotate,
        SucceededRotate: ($, { key }) => $.evolve({ notice: "rotated", justMinted: (minted) => [...minted, key] }),

        ClickedSetRevoked: clickedSetRevoked,
        SucceededSetRevoked: ($, { revoked }) => $.evolve({ notice: revoked ? "revoked" : "reEnabled" }),

        ClickedDelete: clickedDelete,
        SucceededDelete: ($) => $.evolve({ notice: "deleted" }),

        ClickedCopy: ($, { key }) => $.run(CopyKey.make({ key })),
        SucceededCopy: ($) => $.evolve({ notice: "copied" }),

        FailedAction: ($, { problem }) => $.evolve({ problem }),

        // App owns the session and the navigation.
        FoundSignedOut: ($) => $.emit(KeysPageEvents.SignedOutElsewhere()),
    },
    view: (h, model) => {
        const { keys: msgs, shared } = messagesFor(h.props.language);

        return h.div.class("relative z-10 flex min-h-screen flex-col items-center p-8 pt-24").children(
            h.div.class("flex w-full max-w-3xl flex-col gap-6").children(
                h.div.class("flex flex-wrap items-center justify-between gap-3").children(
                    h.h1.class("font-pixel text-dark-blue text-lg").children(
                        Option.match(h.props.displayName, {
                            onSome: (name) => msgs.headingFor(name),
                            onNone: () => msgs.heading,
                        })
                    ),
                    h.form
                        .attrs({ method: "post", action: "/logout" })
                        .children(h.button.class(quietButton).attr("type", "submit").children(msgs.signOut))
                ),
                model.notice !== null && banner(h, "notice", msgs.notices[model.notice]),
                model.problem !== null && banner(h, "problem", problemText(msgs, model.problem)),
                keysSection(h, msgs, shared, model)
            )
        );
    },
});

export const KeysPage = KeysPageNoDeps.pipe(
    Component.provide(
        Layer.mergeAll(
            GetKeys.layer,
            GetScopes.layer,
            CreateKey.layer,
            RotateKey.layer,
            RevokeKey.layer,
            EnableKey.layer,
            DeleteKey.layer
        ).pipe(Layer.provide(Self.layer))
    )
);
