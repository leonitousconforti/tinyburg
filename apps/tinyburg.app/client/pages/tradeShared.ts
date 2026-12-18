/** What the list of trades and the page of one trade have in common. */

import type { Html } from "effect/ui/html";

import { UiHttpApi } from "effect/ui";

import type { TradesMessages } from "../messages/types.ts";

import { type Trade as TradeSchema, Api as TreasuryApi } from "@tinyburg/treasury-sdk/Sdk";

import { Treasury } from "../backend.ts";

export type Trade = typeof TradeSchema.Type;
export type ItemSpecValue = Trade["gives"];

// DATA

/** The treasury's trade endpoints, which all take the visitor's access token. */
export const tradeEndpoint = { api: TreasuryApi, client: Treasury, group: "TreasuryGroup" } as const;

/** The visitor's trades. Every action on a trade changes what this lists. */
export class GetTrades extends UiHttpApi.QueryService<GetTrades>()("tinyburg/GetTrades", {
    ...tradeEndpoint,
    endpoint: "ListTrades",
    staleTime: 0,
}) {}

/** A friend code as the game writes it. People type them as they please. */
export const friendCode = (typed: string): string => typed.trim().toUpperCase();

// VIEW

export const primaryButton =
    "font-pixel shadow-pixel hover:shadow-pixel-hover bg-sky-blue shrink-0 rounded-lg border-2 border-sky-dark px-4 py-3 text-[0.6rem] text-white transition-all hover:-translate-x-0.5 hover:-translate-y-0.5 disabled:pointer-events-none disabled:opacity-50";

export const inputClass =
    "font-mono w-full rounded-lg border-2 border-gray-300 bg-white px-3 py-2 text-lg text-gray-800 focus:border-sky-blue focus:outline-none";

export const labelClass = "font-pixel text-[0.6rem] text-gray-600";

/** Who a trade is between. */
export const parties = (msgs: TradesMessages, trade: Trade): string =>
    `${trade.proposerPlayerId} ⇄ ${trade.counterpartyPlayerId ?? msgs.openOffer}`;

/** A short human summary of what one side puts in. */
export const itemSummary = (msgs: TradesMessages, spec: ItemSpecValue): string => {
    if (spec._tag === "GiftItem") {
        return spec.item.length > 24 ? `${spec.item.slice(0, 24)}…` : spec.item;
    }
    return spec.items
        .map((entry) =>
            entry.kind === "coins" || entry.kind === "bux"
                ? `${entry.amount ?? 0} ${msgs.kinds[entry.kind]}`
                : msgs.kinds[entry.kind]
        )
        .join(", ");
};

export const stateChip = <M>(h: Html.H<M>, msgs: TradesMessages, state: Trade["state"]) => {
    const settled = state === "settled";
    const bad = state === "failed" || state === "expired" || state === "cancelled";
    return h.span
        .class(
            settled
                ? "font-pixel rounded bg-green-600 px-2 py-1 text-[0.5rem] text-white"
                : bad
                  ? "font-pixel rounded bg-red-400 px-2 py-1 text-[0.5rem] text-white"
                  : "font-pixel bg-sky-dark rounded px-2 py-1 text-[0.5rem] text-white"
        )
        .children(msgs.states[state]);
};

export const mechanismChip = <M>(h: Html.H<M>, msgs: TradesMessages, mechanism: Trade["mechanism"]) =>
    h.span
        .class("font-pixel rounded border-2 border-gray-300 px-2 py-1 text-[0.5rem] text-gray-600")
        .children(msgs.mechanisms[mechanism]);

const chipOn = "font-pixel bg-sky-dark rounded px-2 py-1 text-[0.5rem] text-white";
const chipOff = "font-pixel rounded border-2 border-gray-300 bg-white px-2 py-1 text-[0.5rem] text-gray-600";

/** One of several things to pick from. */
export const chip = <M>(h: Html.H<M>, label: string, selected: boolean, onClick: M) =>
    h.button
        .class(selected ? chipOn : chipOff)
        .attr("type", "button")
        .on("click", onClick)
        .children(label);
