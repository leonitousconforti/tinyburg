import { Layer, Option, Schema as S } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, UiHttpApi, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import type { TradesMessages } from "../messages/types.ts";
import type { TradeDetail } from "@tinyburg/treasury-sdk/Sdk";

import { PlayerIdSchema } from "@tinyburg/nimblebit-sdk/NimblebitConfig";
import { Language, longDate } from "@tinyburg/shared-ui/Internationalization";
import { onSignedOut } from "@tinyburg/shared-ui/Requests";

import { Api, GetLinkedTowers, Treasury } from "../backend.ts";
import { messagesFor } from "../messages/index.ts";
import { leaveSession } from "../routes.ts";
import { appBackLink, banner, card, dangerButton } from "../ui/chrome.ts";
import {
    GetTrades,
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

type Detail = typeof TradeDetail.Type;

/** Where a trade stays once it gets there. */
const finished: ReadonlySet<Trade["state"]> = new Set(["settled", "cancelled", "refunded", "expired", "failed"]);

// QUERIES

// Until it is finished, a trade moves on without this page: the treasury works
// through it, and so does the other trader. A trade that never loaded is not
// asked for again.
export class GetTrade extends UiHttpApi.QueryService<GetTrade>()("tinyburg/GetTrade", {
    ...tradeEndpoint,
    endpoint: "GetTrade",
    staleTime: 0,
    refetchInterval: (result) =>
        Option.match(AsyncResult.value(result), {
            onNone: () => undefined,
            onSome: ({ trade }) => (finished.has(trade.state) ? undefined : "5 seconds"),
        }),
}) {}

// COMMANDS

// Whatever the action is, it changes the trade it is taken on, here and in the
// list.
const changed = ({ params }: { readonly params: { readonly tradeId: string } }) => [
    GetTrade.entry({ params }),
    GetTrades,
];

export class AcceptTrade extends UiHttpApi.CommandService<AcceptTrade>()("tinyburg/AcceptTrade", {
    ...tradeEndpoint,
    endpoint: "AcceptTrade",
    invalidates: changed,
}) {}

export class CancelTrade extends UiHttpApi.CommandService<CancelTrade>()("tinyburg/CancelTrade", {
    ...tradeEndpoint,
    endpoint: "CancelTrade",
    invalidates: changed,
}) {}

export class ConfirmSplice extends UiHttpApi.CommandService<ConfirmSplice>()("tinyburg/ConfirmSplice", {
    ...tradeEndpoint,
    endpoint: "ConfirmSplice",
    invalidates: changed,
}) {}

// COMPONENT

const Notice = S.Literals(["accepted", "cancelled", "confirmed"]);
const Problem = S.Literals(["badOffer", "notAllowed", "actionFailed", "conflict"]);

export const TradeDetailPageMessage = UiSchema.TaggedEnum({
    UpdatedAcceptPlayer: { playerId: S.String },
    ClickedAccept: { playerId: S.String },
    ClickedCancel: {},
    ClickedConfirm: {},
    SucceededAction: { notice: Notice },
    FailedAction: { problem: Problem },

    /** The session ended somewhere else while this page was open. */
    FoundSignedOut: {},
});

const TradeDetailPageDef = Html.component({
    name: "TradeDetailPage",
    props: S.Struct({ language: Language, tradeId: S.String }),
    model: S.Struct({
        notice: S.NullOr(Notice),
        problem: S.NullOr(Problem),
        /** The tower to accept an open offer with, picked or typed. Empty until then. */
        acceptPlayerId: S.String,
    }),
    message: TradeDetailPageMessage,
    queries: {
        detail: {
            query: GetTrade,
            args: ({ props: { tradeId } }) => ({ params: { tradeId } }),
            onChange: onSignedOut(TradeDetailPageMessage.FoundSignedOut),
        },
        // What an open offer can be accepted with.
        towers: {
            query: GetLinkedTowers,
            args: () => ({}),
            onChange: onSignedOut(TradeDetailPageMessage.FoundSignedOut),
        },
    },
});

/** Starting an action clears whatever the last one had to say about itself. */
const starting = TradeDetailPageDef.update(($) => $.evolve({ notice: null, problem: null }));

const failedAction = (error: { readonly _tag: string }) =>
    error._tag === "Unauthorized"
        ? TradeDetailPageMessage.FoundSignedOut()
        : TradeDetailPageMessage.FailedAction({ problem: error._tag === "Conflict" ? "conflict" : "actionFailed" });

const decodePlayerId = S.decodeUnknownOption(PlayerIdSchema);

const clickedAccept = TradeDetailPageDef.update("ClickedAccept", ($, { playerId }) =>
    Option.match(decodePlayerId(friendCode(playerId)), {
        onNone: () => $.evolve({ notice: null, problem: "badOffer" }),
        onSome: (playerId) =>
            $.combine(starting).run(
                AcceptTrade.make({ params: { tradeId: $.props.tradeId }, payload: { playerId } }).pipe(
                    Command.match({
                        onSuccess: () => TradeDetailPageMessage.SucceededAction({ notice: "accepted" }),
                        onFailure: (error) =>
                            error._tag === "Forbidden"
                                ? TradeDetailPageMessage.FailedAction({ problem: "notAllowed" })
                                : failedAction(error),
                    })
                )
            ),
    })
);

/** What cancelling or confirming comes to. */
const settledAs = (notice: typeof Notice.Type) =>
    Command.match({
        onSuccess: () => TradeDetailPageMessage.SucceededAction({ notice }),
        onFailure: failedAction,
    });

const clickedCancel = TradeDetailPageDef.update("ClickedCancel", ($) =>
    $.combine(starting).run(CancelTrade.make({ params: { tradeId: $.props.tradeId } }).pipe(settledAs("cancelled")))
);

const clickedConfirm = TradeDetailPageDef.update("ClickedConfirm", ($) =>
    $.combine(starting).run(ConfirmSplice.make({ params: { tradeId: $.props.tradeId } }).pipe(settledAs("confirmed")))
);

// VIEW

const legRow = <M>(h: Html.H<M>, msgs: TradesMessages, leg: Detail["legs"][number]) =>
    h.div
        .class("flex flex-wrap items-center gap-3 rounded-lg border-2 border-gray-300 bg-white px-4 py-3")
        .children(
            h.div
                .class("min-w-0 flex-1")
                .children(
                    h.div.class("font-mono text-xl text-gray-800").children(`${leg.fromPlayerId} → ${leg.toPlayerId}`),
                    h.div.class("font-mono text-base wrap-break-word text-gray-500").children(leg.item)
                ),
            h.span
                .class("font-pixel bg-sky-dark rounded px-2 py-1 text-[0.5rem] text-white")
                .children(msgs.legStates[leg.state])
        );

const historyRow = <M>(h: Html.H<M>, language: Language, entry: Detail["ledger"][number], index: number) =>
    h.div
        .key(`${index}`)
        .class("font-mono flex flex-wrap justify-between gap-2 border-b border-gray-200 py-2 text-base text-gray-600")
        .children(h.span(entry.event), h.span.class("text-gray-400").children(longDate(language, entry.at)));

/**
 * An open offer needs to know which of the caller's towers takes it: chips
 * when the linked list is at hand, typed fallback when it is not.
 */
const acceptPlayerPicker = TradeDetailPageDef.fragment((h, acceptPlayerId: string) => {
    const towers = AsyncResult.getOrElse(h.queries.towers, () => []);

    return towers.length > 0
        ? h.div
              .class("flex flex-wrap gap-2")
              .children(
                  towers.map(({ playerId }) =>
                      chip(
                          h,
                          playerId,
                          acceptPlayerId === playerId,
                          TradeDetailPageMessage.UpdatedAcceptPlayer({ playerId })
                      )
                  )
              )
        : h.input
              .class(inputClass)
              .attr("type", "text")
              .value(acceptPlayerId)
              .on("input", ({ value }) => TradeDetailPageMessage.UpdatedAcceptPlayer({ playerId: value }));
});

const actions = TradeDetailPageDef.fragment((h, msgs: TradesMessages, trade: Trade, acceptPlayerId: string) => {
    // With a single tower there is nothing to pick.
    const towers = AsyncResult.getOrElse(h.queries.towers, () => []);
    const accepting = acceptPlayerId === "" && towers.length === 1 ? towers[0].playerId : acceptPlayerId;

    // One action at a time: while any of them runs, none can be started.
    const busy = h.isRunning(AcceptTrade) || h.isRunning(CancelTrade) || h.isRunning(ConfirmSplice);

    const cancellable =
        trade.role !== undefined &&
        (trade.state === "proposed" ||
            trade.state === "accepted" ||
            trade.state === "awaiting_confirmation" ||
            trade.state === "escrowing" ||
            trade.state === "escrowed");

    const acceptable = trade.state === "proposed" && trade.role !== "proposer";

    const confirming =
        trade.mechanism === "splice" && trade.state === "awaiting_confirmation" && trade.role !== undefined;
    const confirmed =
        (trade.role === "proposer" ? trade.proposerConfirmedAt : trade.counterpartyConfirmedAt) !== undefined;

    const acceptButton = (playerId: string) =>
        h.button
            .class(primaryButton)
            .attr("type", "button")
            .disabled(busy || playerId === "")
            .on("click", TradeDetailPageMessage.ClickedAccept({ playerId }))
            .children(busy ? msgs.accepting : msgs.acceptButton);

    return h.div.class("flex flex-col gap-4").children(
        acceptable &&
            (trade.counterpartyPlayerId !== undefined
                ? // A directed trade already names the tower it is for; one
                  // click accepts as it, nothing to type.
                  acceptButton(trade.counterpartyPlayerId)
                : h.div
                      .class("flex flex-col gap-2")
                      .children(
                          h.span.class(labelClass).children(msgs.acceptPlayerLabel),
                          acceptPlayerPicker(h, accepting),
                          acceptButton(accepting)
                      )),
        confirming &&
            (confirmed
                ? banner(h, "notice", msgs.awaitingOther)
                : h.div
                      .class("flex flex-col gap-3")
                      .children(
                          banner(h, "problem", msgs.confirmWarning),
                          h.button
                              .class(primaryButton)
                              .attr("type", "button")
                              .disabled(busy)
                              .on("click", TradeDetailPageMessage.ClickedConfirm())
                              .children(msgs.confirmButton)
                      )),
        cancellable &&
            h.button
                .class(dangerButton)
                .attr("type", "button")
                .disabled(busy)
                .on("click", TradeDetailPageMessage.ClickedCancel())
                .children(msgs.cancelButton)
    );
});

export const TradeDetailPageNoDeps = TradeDetailPageDef.make({
    init: () => ({ notice: null, problem: null, acceptPlayerId: "" }),
    update: {
        UpdatedAcceptPlayer: ($, { playerId }) => $.evolve({ acceptPlayerId: playerId }),
        ClickedAccept: clickedAccept,
        ClickedCancel: clickedCancel,
        ClickedConfirm: clickedConfirm,
        SucceededAction: ($, { notice }) => $.evolve({ notice }),
        FailedAction: ($, { problem }) => $.evolve({ problem }),
        FoundSignedOut: ($) => $.run(leaveSession),
    },
    view: (h, { acceptPlayerId, notice, problem }) => {
        const { language } = h.props;
        const { trades: msgs } = messagesFor(language);
        const { detail } = h.queries;

        const body = ({ ledger, legs, trade }: Detail) =>
            h.div.class("flex w-full max-w-2xl flex-col gap-6").children(
                h.h1.class("font-pixel text-dark-blue text-lg").children(parties(msgs, trade)),
                h.div
                    .class("flex flex-wrap items-center gap-2")
                    .children(stateChip(h, msgs, trade.state), mechanismChip(h, msgs, trade.mechanism)),
                // What accepting or confirming said about the trade is old
                // news once it is finished.
                notice !== null &&
                    (notice === "cancelled" || !finished.has(trade.state)) &&
                    banner(h, "notice", msgs.notices[notice]),
                problem !== null && banner(h, "problem", msgs.problems[problem]),
                h.section
                    .class(card)
                    .children(
                        h.div
                            .class("font-mono flex flex-col gap-1 text-lg text-gray-600")
                            .children(
                                h.span(msgs.gives(itemSummary(msgs, trade.gives))),
                                h.span(msgs.wants(itemSummary(msgs, trade.wants))),
                                h.span(msgs.expires(longDate(language, trade.expiresAt))),
                                trade.failureReason !== undefined &&
                                    h.span.class("text-red-700").children(msgs.failureReason(trade.failureReason))
                            )
                    ),
                actions(h, msgs, trade, acceptPlayerId),
                legs.length > 0 &&
                    h.section
                        .class(card)
                        .children(
                            h.h2.class("font-pixel mb-4 text-lg text-gray-800").children(msgs.legsHeading),
                            h.div.class("flex flex-col gap-3").children(legs.map((leg) => legRow(h, msgs, leg)))
                        ),
                ledger.length > 0 &&
                    h.section
                        .class(card)
                        .children(
                            h.h2.class("font-pixel mb-4 text-lg text-gray-800").children(msgs.historyHeading),
                            h.div
                                .class("flex flex-col")
                                .children(ledger.map((entry, index) => historyRow(h, language, entry, index)))
                        )
            );

        return h.div.class("relative z-10 flex min-h-screen flex-col items-center p-8 pt-24").children(
            appBackLink(h, "/trades", msgs.backToTrades),
            Option.match(AsyncResult.value(detail), {
                onSome: body,
                onNone: () =>
                    AsyncResult.isFailure(detail)
                        ? h.p.class("font-mono text-xl text-red-700").children(msgs.loadFailed)
                        : h.p.class("font-mono text-xl text-gray-600").children(msgs.loading),
            })
        );
    },
});

export const TradeDetailPage = TradeDetailPageNoDeps.pipe(
    Component.provide(
        Layer.mergeAll(
            Layer.mergeAll(GetTrade.layer, AcceptTrade.layer, CancelTrade.layer, ConfirmSplice.layer).pipe(
                Layer.provide(Treasury.layer)
            ),
            GetLinkedTowers.layer.pipe(Layer.provide(Api.layer))
        )
    )
);
