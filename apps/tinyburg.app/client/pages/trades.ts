import type { View } from "effect/ui";

import { Layer, Option, Schema as S, Struct } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, UiHttpApi, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import type { TradesMessages } from "../messages/types.ts";

import { PlayerIdSchema } from "@tinyburg/nimblebit-sdk/NimblebitConfig";
import { Language, longDate } from "@tinyburg/shared-ui/Internationalization";
import { onSignedOut } from "@tinyburg/shared-ui/Requests";
import { SyncItemType } from "@tinyburg/tinytower-sdk/SyncItemType";
import { type Inventory as InventorySchema, TradeMechanism, TradeProposal } from "@tinyburg/treasury-sdk/Sdk";

import { Api, GetLinkedTowers, Treasury } from "../backend.ts";
import { messagesFor } from "../messages/index.ts";
import { leaveSession } from "../routes.ts";
import { appBackLink, banner, card, quietButton } from "../ui/chrome.ts";
import {
    GetTrades,
    type ItemSpecValue,
    type Trade,
    chip,
    friendCode,
    inputClass,
    itemSummary,
    labelClass,
    mechanismChip,
    parties,
    primaryButton,
    stateChip,
    tradeEndpoint,
} from "./tradeShared.ts";

type Inventory = typeof InventorySchema.Type;

const SpliceKind = S.Literals(["bitizen", "costume", "pet", "coins", "bux"]);
type SpliceKind = typeof SpliceKind.Type;

// QUERIES

/** Whether the treasury may act on the visitor's towers, and where to let it. */
export class GetGrant extends UiHttpApi.QueryService<GetGrant>()("tinyburg/GetGrant", {
    ...tradeEndpoint,
    endpoint: "GrantStatus",
    staleTime: 0,
}) {}

/**
 * What a tower could put into a trade. Answering pulls the tower's save from
 * Nimblebit, so it is not asked again each time the visitor comes back to the
 * tab.
 */
export class GetInventory extends UiHttpApi.QueryService<GetInventory>()("tinyburg/GetInventory", {
    ...tradeEndpoint,
    endpoint: "ListInventory",
    staleTime: "5 minutes",
}) {}

// COMMANDS

export class ProposeTrade extends UiHttpApi.CommandService<ProposeTrade>()("tinyburg/ProposeTrade", {
    ...tradeEndpoint,
    endpoint: "ProposeTrade",
    invalidates: () => [GetTrades],
}) {}

// COMPONENT

/**
 * The propose form as typed, everything a string until submit: parsing
 * happens once, then, and a form that does not parse is a `badOffer` banner
 * rather than a request.
 */
const ProposeForm = S.Struct({
    mechanism: TradeMechanism,
    proposerPlayerId: S.String,
    counterpartyPlayerId: S.String,
    giveKind: SpliceKind,
    give: S.String,
    wantKind: SpliceKind,
    want: S.String,
    ttlHours: S.String,
});
type ProposeForm = typeof ProposeForm.Type;

const initialForm: ProposeForm = {
    mechanism: "gift",
    proposerPlayerId: "",
    counterpartyPlayerId: "",
    giveKind: "bitizen",
    give: "",
    wantKind: "bitizen",
    want: "",
    ttlHours: "24",
};

export const TradesPageMessage = UiSchema.TaggedEnum({
    ToggledPropose: {},
    UpdatedForm: { change: ProposeForm.mapFields(Struct.map(S.optionalKey)) },
    /** A tower chip was clicked: sets the proposer and loads its inventory. */
    PickedTower: { playerId: PlayerIdSchema },
    SubmittedPropose: {},
    SucceededProposeTrade: {},
    FailedProposeTrade: { problem: S.Literals(["badOffer", "notAllowed", "actionFailed"]) },

    /** The session ended somewhere else while this page was open. */
    FoundSignedOut: {},
});

const TradesPageDef = Html.component({
    name: "TradesPage",
    props: S.Struct({ language: Language, connected: S.UndefinedOr(S.String), error: S.UndefinedOr(S.String) }),
    model: S.Struct({
        notice: S.NullOr(S.Literals(["connected", "proposed"])),
        problem: S.NullOr(S.Literals(["connectFailed", "badOffer", "notAllowed", "actionFailed"])),
        showPropose: S.Boolean,
        form: ProposeForm,
        /** The tower picked last. A friend code typed by hand never lists an inventory. */
        pickedTower: S.NullOr(PlayerIdSchema),
    }),
    message: TradesPageMessage,
    queries: {
        grant: { query: GetGrant, args: () => ({}), onChange: onSignedOut(TradesPageMessage.FoundSignedOut) },
        trades: { query: GetTrades, args: () => ({}), onChange: onSignedOut(TradesPageMessage.FoundSignedOut) },
        // What the form's tower picker offers.
        towers: { query: GetLinkedTowers, args: () => ({}), onChange: onSignedOut(TradesPageMessage.FoundSignedOut) },
        inventory: {
            query: GetInventory,
            args: ({ model: { form, pickedTower } }) =>
                pickedTower !== null && pickedTower === form.proposerPlayerId
                    ? { params: { playerId: pickedTower } }
                    : undefined,
            // One tower's items are not another's to give.
            dropPrevious: true,
            onChange: onSignedOut(TradesPageMessage.FoundSignedOut),
        },
    },
});

/**
 * One typed form entry turned into the item spec the api takes, or undefined
 * when there is nothing in it to send.
 */
const itemSpecFor = (form: ProposeForm, kind: SpliceKind, value: string): ItemSpecValue | undefined => {
    if (value === "") return undefined;
    if (form.mechanism === "gift") return { _tag: "GiftItem", itemType: SyncItemType.Play, item: value };
    if (kind === "coins" || kind === "bux") {
        const amount = Number(value);
        return amount > 0 ? { _tag: "SpliceItems", items: [{ kind, amount }] } : undefined;
    }
    return { _tag: "SpliceItems", items: [{ kind, item: value }] };
};

const decodeProposal = S.decodeUnknownOption(TradeProposal);

const parseProposal = (form: ProposeForm) => {
    const counterparty = friendCode(form.counterpartyPlayerId);
    const ttlHours = Number(form.ttlHours);
    return decodeProposal({
        mechanism: form.mechanism,
        game: "tinytower",
        proposerPlayerId: friendCode(form.proposerPlayerId),
        counterpartyPlayerId: counterparty === "" ? undefined : counterparty,
        gives: itemSpecFor(form, form.giveKind, form.give),
        wants: itemSpecFor(form, form.wantKind, form.want),
        // A longer offer is cut to the longest there is, but only whole hours parse.
        ttlHours: Number.isInteger(ttlHours) ? Math.min(ttlHours, 168) : undefined,
    });
};

const submittedPropose = TradesPageDef.update("SubmittedPropose", ($) =>
    Option.match(parseProposal($.model.form), {
        onNone: () => $.evolve({ notice: null, problem: "badOffer" }),
        onSome: (payload) =>
            $.evolve({ notice: null, problem: null }).run(
                ProposeTrade.make({ payload }).pipe(
                    Command.match({
                        onSuccess: () => TradesPageMessage.SucceededProposeTrade(),
                        onFailure: (error) =>
                            error._tag === "Unauthorized"
                                ? TradesPageMessage.FoundSignedOut()
                                : TradesPageMessage.FailedProposeTrade({
                                      problem:
                                          error._tag === "BadRequest"
                                              ? "badOffer"
                                              : error._tag === "Forbidden"
                                                ? "notAllowed"
                                                : "actionFailed",
                                  }),
                    })
                )
            ),
    })
);

// VIEW

const hintClass = "font-mono text-base text-gray-500";

/** Leads to the treasury's own site, which sends the visitor back here with the outcome. */
const connectSection = <M>(h: Html.H<M>, msgs: TradesMessages, connectUrl: string) =>
    h.section
        .class(card)
        .children(
            h.h2.class("font-pixel mb-2 text-lg text-gray-800").children(msgs.connectHeading),
            h.p.class("font-mono mb-6 text-lg text-gray-500").children(msgs.connectBody),
            h.a.class(primaryButton).attr("href", connectUrl).children(msgs.connectButton)
        );

const formField = <M>(h: Html.H<M>, label: string, control: View.Input<M>, hint?: string) =>
    h.label
        .class("flex flex-col gap-1")
        .children(
            h.span.class(labelClass).children(label),
            control,
            hint !== undefined && h.span.class(hintClass).children(hint)
        );

/** Like {@link formField} for a row of buttons: a label would click the first of them. */
const formGroup = <M>(h: Html.H<M>, label: string, buttons: View.Input<M>, hint?: string) =>
    h.div
        .class("flex flex-col gap-1")
        .attr("role", "group")
        .attr("aria-label", label)
        .children(
            h.span.class(labelClass).children(label),
            buttons,
            hint !== undefined && h.span.class(hintClass).children(hint)
        );

const updatedForm = (change: Partial<ProposeForm>) => TradesPageMessage.UpdatedForm({ change });

const kindSelect = <M>(h: Html.H<M>, msgs: TradesMessages, value: SpliceKind, onPick: (kind: SpliceKind) => M) =>
    h.div
        .class("flex flex-wrap gap-2")
        .children(SpliceKind.literals.map((kind) => chip(h, msgs.kinds[kind], kind === value, onPick(kind))));

/** Encoded item strings are not for reading; a stub is enough to tell chips apart. */
const shorten = (value: string): string => (value.length > 18 ? `${value.slice(0, 18)}…` : value);

const isCurrency = (kind: SpliceKind) => kind === "coins" || kind === "bux";

/** The things in a tower that the form could give, each as the entry that gives it. */
const tradable = (inventory: Inventory, { giveKind, mechanism }: ProposeForm) => {
    if (mechanism === "gift") {
        return inventory.bitizens.map((encoded) => ({ label: shorten(encoded), value: `bit:${encoded}` }));
    }
    const held = { bitizen: inventory.bitizens, costume: inventory.costumes, pet: inventory.pets, coins: [], bux: [] };
    return held[giveKind].map((encoded) => ({ label: shorten(encoded), value: encoded }));
};

/**
 * The "you give" side, fed by the picked tower's real inventory: chips for
 * the tradable things, a live balance for currency, and the manual input
 * always underneath so nothing is gated on the fetch.
 *
 * The treasury also refuses the inventory when it holds no grant yet. The
 * connect section is already on the page then, so the picker just reads as
 * unavailable rather than raising an error.
 */
const giveField = TradesPageDef.fragment((h, msgs: TradesMessages, form: ProposeForm) => {
    const inventory = Option.getOrUndefined(AsyncResult.value(h.queries.inventory));
    const splice = form.mechanism === "splice";
    const currency = splice && isCurrency(form.giveKind);
    const options = inventory === undefined ? [] : tradable(inventory, form);

    return h.div.class("flex flex-col gap-2").children(
        h.span.class(labelClass).children(msgs.youGiveLabel),
        splice && kindSelect(h, msgs, form.giveKind, (giveKind) => updatedForm({ giveKind })),
        options.length > 0 && [
            h.span.class(hintClass).children(msgs.available(options.length)),
            h.div
                .class("flex flex-wrap gap-2")
                .children(
                    options
                        .slice(0, 30)
                        .map(({ label, value }) => chip(h, label, form.give === value, updatedForm({ give: value })))
                ),
        ],
        currency &&
            inventory !== undefined &&
            h.span
                .class(hintClass)
                .children(msgs.balance(String(form.giveKind === "coins" ? inventory.coins : inventory.bux))),
        inventory === undefined &&
            AsyncResult.isFailure(h.queries.inventory) &&
            h.span.class("font-mono text-base text-red-700").children(msgs.inventoryLoadFailed),
        h.input
            .class(inputClass)
            .attr("type", "text")
            .value(form.give)
            .on("input", ({ value }) => updatedForm({ give: value })),
        h.span.class(hintClass).children(currency ? msgs.amountHint : msgs.itemHint)
    );
});

/** The "you want" side stays manual: the counterparty's inventory is not ours to list. */
const wantField = TradesPageDef.fragment((h, msgs: TradesMessages, form: ProposeForm) => {
    const splice = form.mechanism === "splice";

    return h.div.class("flex flex-col gap-2").children(
        h.span.class(labelClass).children(msgs.youWantLabel),
        splice && kindSelect(h, msgs, form.wantKind, (wantKind) => updatedForm({ wantKind })),
        h.input
            .class(inputClass)
            .attr("type", "text")
            .value(form.want)
            .on("input", ({ value }) => updatedForm({ want: value })),
        h.span.class(hintClass).children(splice && isCurrency(form.wantKind) ? msgs.amountHint : msgs.wantHint)
    );
});

const proposeForm = TradesPageDef.fragment((h, msgs: TradesMessages, form: ProposeForm) => {
    const proposing = h.isRunning(ProposeTrade);
    const towers = AsyncResult.getOrElse(h.queries.towers, () => []);

    return h.form
        .class("flex flex-col gap-4")
        .on("submit", TradesPageMessage.SubmittedPropose())
        .children(
            formGroup(
                h,
                msgs.mechanismLabel,
                h.div.class("flex gap-2").children(
                    h.button
                        .class(form.mechanism === "gift" ? primaryButton : quietButton)
                        .attr("type", "button")
                        .on("click", updatedForm({ mechanism: "gift" }))
                        .children(msgs.mechanismGift),
                    h.button
                        .class(form.mechanism === "splice" ? primaryButton : quietButton)
                        .attr("type", "button")
                        .on("click", updatedForm({ mechanism: "splice" }))
                        .children(msgs.mechanismSplice)
                )
            ),
            towers.length > 0
                ? formGroup(
                      h,
                      msgs.yourTowerLabel,
                      h.div
                          .class("flex flex-wrap gap-2")
                          .children(
                              towers.map(({ playerId }) =>
                                  chip(
                                      h,
                                      playerId,
                                      form.proposerPlayerId === playerId,
                                      TradesPageMessage.PickedTower({ playerId })
                                  )
                              )
                          ),
                      msgs.pickTower
                  )
                : formField(
                      h,
                      msgs.yourTowerLabel,
                      h.input
                          .class(inputClass)
                          .attr("type", "text")
                          .value(form.proposerPlayerId)
                          .on("input", ({ value }) => updatedForm({ proposerPlayerId: value })),
                      msgs.orTypeCode
                  ),
            formField(
                h,
                msgs.counterpartyLabel,
                h.input
                    .class(inputClass)
                    .attr("type", "text")
                    .value(form.counterpartyPlayerId)
                    .on("input", ({ value }) => updatedForm({ counterpartyPlayerId: value })),
                msgs.counterpartyHint
            ),
            giveField(h, msgs, form),
            wantField(h, msgs, form),
            formField(
                h,
                msgs.ttlLabel,
                h.input
                    .class(inputClass)
                    .attr("type", "number")
                    .value(form.ttlHours)
                    .on("input", ({ value }) => updatedForm({ ttlHours: value }))
            ),
            h.div.class("flex gap-3").children(
                h.button
                    .class(primaryButton)
                    .attr("type", "submit")
                    .disabled(proposing)
                    .children(proposing ? msgs.proposing : msgs.submitPropose),
                h.button
                    .class(quietButton)
                    .attr("type", "button")
                    .on("click", TradesPageMessage.ToggledPropose())
                    .children(msgs.proposeCancel)
            )
        );
});

const tradeCard = <M>(h: Html.H<M>, msgs: TradesMessages, language: Language, trade: Trade) =>
    h.a
        .key(trade.id)
        .class(
            "shadow-pixel hover:shadow-pixel-hover hover:border-sky-blue flex flex-wrap items-center gap-3 rounded-lg border-2 border-gray-300 bg-white px-4 py-3 no-underline transition-all hover:-translate-x-0.5 hover:-translate-y-0.5"
        )
        .attr("href", `/trades/${trade.id}`)
        .children(
            h.div
                .class("min-w-0 flex-1")
                .children(
                    h.div
                        .class("flex flex-wrap items-center gap-2")
                        .children(
                            h.span.class("font-mono text-xl text-gray-800").children(parties(msgs, trade)),
                            stateChip(h, msgs, trade.state),
                            mechanismChip(h, msgs, trade.mechanism)
                        ),
                    h.div
                        .class("font-mono text-base text-gray-500")
                        .children(
                            `${msgs.gives(itemSummary(msgs, trade.gives))} · ${msgs.wants(itemSummary(msgs, trade.wants))}`
                        ),
                    h.div
                        .class("font-mono text-base text-gray-500")
                        .children(msgs.expires(longDate(language, trade.expiresAt)))
                ),
            h.span.class("font-pixel shrink-0 text-[0.6rem] text-gray-500").children(msgs.viewTrade)
        );

const tradeList = TradesPageDef.fragment((h, msgs: TradesMessages) => {
    const { trades } = h.queries;

    return Option.match(AsyncResult.value(trades), {
        onSome: (held) =>
            held.length === 0
                ? h.p.class("font-mono text-xl text-gray-600").children(msgs.emptyTrades)
                : h.div
                      .class("flex flex-col gap-4")
                      .children(held.map((trade) => tradeCard(h, msgs, h.props.language, trade))),
        onNone: () =>
            AsyncResult.isFailure(trades)
                ? h.p.class("font-mono text-xl text-red-700").children(msgs.loadFailed)
                : h.p.class("font-mono text-xl text-gray-600").children(msgs.loading),
    });
});

export const TradesPageNoDeps = TradesPageDef.make({
    // The connect flow is a cross-origin round trip that lands back here with
    // its outcome in the url, so the page opens saying how it went.
    init: ({ props: { connected, error } }) => ({
        notice: error === undefined && connected === "1" ? "connected" : null,
        problem: error === undefined ? null : "connectFailed",
        showPropose: false,
        form: initialForm,
        pickedTower: null,
    }),
    update: {
        ToggledPropose: ($) => $.evolve({ showPropose: (open) => !open, notice: null, problem: null }),
        UpdatedForm: ($, { change }) => $.evolve({ form: (form) => ({ ...form, ...change }) }),
        PickedTower: ($, { playerId }) =>
            $.evolve({ form: (form) => ({ ...form, proposerPlayerId: playerId }), pickedTower: playerId }),
        SubmittedPropose: submittedPropose,
        SucceededProposeTrade: ($) => $.evolve({ notice: "proposed", showPropose: false, form: initialForm }),
        FailedProposeTrade: ($, { problem }) => $.evolve({ problem }),
        FoundSignedOut: ($) => $.run(leaveSession),
    },
    view: (h, { form, notice, problem, showPropose }) => {
        const { trades: msgs } = messagesFor(h.props.language);
        const grant = Option.getOrUndefined(AsyncResult.value(h.queries.grant));

        return h.div
            .class("relative z-10 flex min-h-screen flex-col items-center p-8 pt-24")
            .children(
                appBackLink(h, "/", msgs.backToHome),
                h.div
                    .class("flex w-full max-w-2xl flex-col gap-6")
                    .children(
                        h.h1.class("font-pixel text-dark-blue text-lg").children(msgs.heading),
                        h.p.class("font-mono text-lg text-gray-600").children(msgs.tagline),
                        notice !== null && banner(h, "notice", msgs.notices[notice]),
                        problem !== null && banner(h, "problem", msgs.problems[problem]),
                        grant?.connected === false && connectSection(h, msgs, grant.connectUrl),
                        h.section
                            .class(card)
                            .children(
                                h.h2.class("font-pixel mb-2 text-lg text-gray-800").children(msgs.proposeHeading),
                                h.p.class("font-mono mb-6 text-lg text-gray-500").children(msgs.duplicationNote),
                                showPropose
                                    ? proposeForm(h, msgs, form)
                                    : h.button
                                          .class(primaryButton)
                                          .attr("type", "button")
                                          .on("click", TradesPageMessage.ToggledPropose())
                                          .children(msgs.proposeToggle)
                            ),
                        h.section
                            .class(card)
                            .children(
                                h.h2.class("font-pixel mb-6 text-lg text-gray-800").children(msgs.tradesHeading),
                                tradeList(h, msgs)
                            )
                    )
            );
    },
});

export const TradesPage = TradesPageNoDeps.pipe(
    Component.provide(
        Layer.mergeAll(
            Layer.mergeAll(GetGrant.layer, GetTrades.layer, GetInventory.layer, ProposeTrade.layer).pipe(
                Layer.provide(Treasury.layer)
            ),
            GetLinkedTowers.layer.pipe(Layer.provide(Api.layer))
        )
    )
);
