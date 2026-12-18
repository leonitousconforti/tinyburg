import { Effect, Layer, Option, Schema as S } from "effect";
import { HttpApiClientError } from "effect/http-api";
import { AsyncResult } from "effect/reactivity";
import { Component, Query, UiHttpApi } from "effect/ui";
import { Html } from "effect/ui/html";

import type { MarketMessages, TradesMessages } from "../messages/types.ts";

import { Language, longDate } from "@tinyburg/shared-ui/Internationalization";
import { type OpenOffer, Api as TreasuryApi } from "@tinyburg/treasury-sdk/Sdk";

import { Treasury } from "../backend.ts";
import { messagesFor } from "../messages/index.ts";
import { appBackLink, card } from "../ui/chrome.ts";

/**
 * The treasury's open offers: public, like its counters, and read by the
 * browser alone for the same reason. One list feeds both market pages.
 */
export class GetOffers extends Query.Service<GetOffers>()("tinyburg/GetOffers", {
    ...UiHttpApi.schemas({ api: TreasuryApi, group: "TreasuryPublicGroup", endpoint: "OpenOffers" }),
    staleTime: 0,
    server: false,
}) {
    static readonly layer = this.toLayer(
        Effect.map(Treasury, (treasury) => () => HttpApiClientError.wrap(treasury.TreasuryPublicGroup.OpenOffers()))
    );
}

type Offer = typeof OpenOffer.Type;
type ItemSpecValue = Offer["gives"];
type Kind = "bitizen" | "costume" | "pet" | "coins" | "bux";

/**
 * The two market pages, by what the offers on them give. Costumes and pets
 * share one: both are things a bitizen wears or keeps.
 */
const Market = S.Literals(["bitizens", "costumes"]);
type Market = typeof Market.Type;

const primaryButton =
    "font-pixel shadow-pixel hover:shadow-pixel-hover bg-sky-blue self-start rounded-lg border-2 border-sky-dark px-4 py-3 text-[0.6rem] text-white no-underline transition-all hover:-translate-x-0.5 hover:-translate-y-0.5";

/** What one side puts in. The gift channel only carries bitizens. */
const kindsOf = (spec: ItemSpecValue): ReadonlyArray<Kind> =>
    spec._tag === "GiftItem" ? ["bitizen"] : spec.items.map((entry) => entry.kind);

const belongsTo = (market: Market, offer: Offer): boolean =>
    kindsOf(offer.gives).some((kind) =>
        market === "bitizens" ? kind === "bitizen" : kind === "costume" || kind === "pet"
    );

/**
 * What one side puts in, for a reader: costumes and pets by name, currency by
 * amount. A bitizen's string carries its name only as indexes into the
 * game's name tables, so it reads as just a bitizen here.
 */
const describe = (msgs: TradesMessages, spec: ItemSpecValue): string =>
    spec._tag === "GiftItem"
        ? msgs.kinds.bitizen
        : spec.items
              .map((entry) =>
                  entry.kind === "coins" || entry.kind === "bux"
                      ? `${entry.amount ?? 0} ${msgs.kinds[entry.kind]}`
                      : entry.kind === "bitizen" || entry.item === undefined
                        ? msgs.kinds[entry.kind]
                        : `${msgs.kinds[entry.kind]} "${entry.item}"`
              )
              .join(", ");

/** One offer. Its page is the trade page, where a signed-in player accepts it. */
const offerCard =
    <M>(h: Html.H<M>, msgs: MarketMessages, trades: TradesMessages, language: Language) =>
    (offer: Offer) =>
        h.a
            .key(offer.id)
            .class(
                "shadow-pixel hover:shadow-pixel-hover hover:border-sky-blue flex flex-wrap items-center gap-3 rounded-lg border-2 border-gray-300 bg-white px-4 py-3 no-underline transition-all hover:-translate-x-0.5 hover:-translate-y-0.5"
            )
            .attr("href", `/trades/${offer.id}`)
            .children(
                h.div
                    .class("min-w-0 flex-1")
                    .children(
                        h.div
                            .class("flex flex-wrap items-center gap-2")
                            .children(
                                h.span.class("font-mono text-xl text-gray-800").children(describe(trades, offer.gives)),
                                h.span
                                    .class(
                                        "font-pixel rounded border-2 border-gray-300 px-2 py-1 text-[0.5rem] text-gray-600"
                                    )
                                    .children(trades.mechanisms[offer.mechanism])
                            ),
                        h.div
                            .class("font-mono text-base text-gray-500")
                            .children(trades.wants(describe(trades, offer.wants))),
                        h.div
                            .class("font-mono text-base text-gray-500")
                            .children(trades.expires(longDate(language, offer.expiresAt)))
                    ),
                h.span.class("font-pixel shrink-0 text-[0.6rem] text-gray-500").children(msgs.viewOffer)
            );

/**
 * A market page: the open offers that give what the page is about, newest
 * first, and a way to make one. Public: the list needs no session, and the
 * trade pages it links to send a signed-out visitor to log in.
 */
export const MarketPageNoDeps = Html.component({
    name: "MarketPage",
    props: S.Struct({ language: Language, market: Market }),
    model: S.Null,
    message: S.Never,
    queries: { offers: { query: GetOffers, args: () => ({}) } },
}).make({
    init: () => null,
    update: ($) => $.model,
    view: (h) => {
        const { language, market } = h.props;
        const { offers } = h.queries;
        const { market: msgs, shared, trades } = messagesFor(language);
        const page = msgs[market];

        const status = (text: string, tone = "text-gray-600") => h.p.class(`font-mono text-xl ${tone}`).children(text);
        const list = (all: ReadonlyArray<Offer>) => {
            const shown = all.filter((offer) => belongsTo(market, offer));
            return shown.length === 0
                ? status(page.empty)
                : h.div.class("flex flex-col gap-4").children(shown.map(offerCard(h, msgs, trades, language)));
        };

        return h.div.class("relative z-10 flex min-h-screen flex-col items-center p-8 pt-24").children(
            appBackLink(h, "/", shared.backToHome),
            h.div.class("flex w-full max-w-2xl flex-col gap-6").children(
                h.h1.class("font-pixel text-dark-blue text-lg").children(page.heading),
                h.p.class("font-mono text-lg text-gray-600").children(page.tagline),
                h.section.class(`${card} flex flex-col gap-6`).children(
                    Option.match(AsyncResult.value(offers), {
                        onSome: list,
                        onNone: () =>
                            AsyncResult.isFailure(offers)
                                ? status(trades.loadFailed, "text-red-700")
                                : status(trades.loading),
                    }),
                    h.a.class(primaryButton).attr("href", "/trades").children(msgs.makeOffer)
                )
            )
        );
    },
});

export const MarketPage = MarketPageNoDeps.pipe(Component.provide(GetOffers.layer.pipe(Layer.provide(Treasury.layer))));
