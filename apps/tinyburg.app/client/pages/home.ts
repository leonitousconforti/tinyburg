import { Effect, Layer, Option, Schema as S } from "effect";
import { HttpApiClientError } from "effect/http-api";
import { AsyncResult } from "effect/reactivity";
import { Component, Query, UiHttpApi } from "effect/ui";
import { Html } from "effect/ui/html";

import type { HomeMessages, SharedMessages } from "../messages/types.ts";

import { Language } from "@tinyburg/shared-ui/Internationalization";
import { Api as TreasuryApi, type TreasuryStats } from "@tinyburg/treasury-sdk/Sdk";

import { Treasury } from "../backend.ts";
import { messagesFor } from "../messages/index.ts";

/**
 * The treasury's public counters. No session involved: they are served with or
 * without a visitor signed in. Read by the browser alone, so a slow treasury
 * cannot hold up the front page.
 */
export class GetStats extends Query.Service<GetStats>()("tinyburg/GetStats", {
    ...UiHttpApi.schemas({ api: TreasuryApi, group: "TreasuryPublicGroup", endpoint: "Stats" }),
    staleTime: 0,
    server: false,
}) {
    static readonly layer = this.toLayer(
        Effect.map(Treasury, (treasury) => () => HttpApiClientError.wrap(treasury.TreasuryPublicGroup.Stats()))
    );
}

const navLink = <M>(h: Html.H<M>, href: string, label: string) =>
    h.a.class("hover:text-gold text-xl text-white no-underline transition-colors").attr("href", href).children(label);

const footerLink = <M>(h: Html.H<M>, href: string, label: string) =>
    h.a
        .class("hover:text-gold mb-2 block text-lg text-white/90 no-underline transition-colors")
        .attr("href", href)
        .children(label);

const heroTower = <M>(h: Html.H<M>, floors: SharedMessages["floors"]) =>
    h.div
        .class("tower tower--hero")
        .children(
            h.div.class("floor roof").children("🏗️"),
            h.div.class("floor food").children(floors.food),
            h.div.class("floor retail").children(floors.retail),
            h.div.class("floor service").children(floors.service),
            h.div.class("floor creative").children(floors.creative),
            h.div.class("floor recreation").children(floors.recreation),
            h.div.class("floor residential").children(floors.residential),
            h.div.class("floor lobby").children(floors.lobby)
        );

const statTiles = <M>(
    h: Html.H<M>,
    msgs: HomeMessages["stats"],
    language: Language,
    stats: typeof TreasuryStats.Type
) => {
    const compact = new Intl.NumberFormat(language, { notation: "compact", maximumFractionDigits: 1 });
    const tile = (stat: number, label: string) =>
        h.div
            .class("bg-dark-blue/90 shadow-pixel border-gold rounded-lg border-3 px-12 py-8 text-center")
            .children(
                h.span.class("font-pixel text-gold block text-3xl").children(compact.format(stat)),
                h.span.class("mt-2 block text-xl text-white").children(label)
            );

    return h.section
        .class("relative z-10 mx-auto flex max-w-6xl flex-wrap justify-center gap-16 px-8 py-16")
        .children(
            tile(stats.activeTraders, msgs.activeTraders),
            tile(stats.settledTrades, msgs.tradesCompleted),
            tile(stats.itemsMoved, msgs.bitizensTraded)
        );
};

const homeView = <M>(
    h: Html.H<M>,
    msgs: HomeMessages,
    shared: SharedMessages,
    language: Language,
    stats: Option.Option<typeof TreasuryStats.Type>
) => {
    const features = [
        { icon: "🏢", ...msgs.features.tradeBitizens },
        { icon: "🎨", ...msgs.features.costumesPets },
        { icon: "🏆", ...msgs.features.goldenTickets },
        { icon: "🤝", ...msgs.features.community },
    ];

    return h.div(
        h.header.class("bg-dark-blue/95 border-gold sticky top-0 z-50 border-b-4 backdrop-blur-sm").children(
            h.nav.class("mx-auto flex max-w-6xl items-center justify-between px-8 py-4").children(
                h.a
                    .class("flex items-center gap-2 text-white no-underline")
                    // This is the front page: back to the top of it.
                    .attr("href", "#")
                    .children(
                        h.span.class("text-3xl").children("🏗️"),
                        h.span.class("font-pixel text-gold text-xl").children("Tinyburg")
                    ),
                h.div
                    .class("hidden gap-8 md:flex")
                    .children(
                        navLink(h, "/trades", msgs.nav.browseTrades),
                        navLink(h, "/bitizens", msgs.nav.bitizens),
                        navLink(h, "/costumes", msgs.nav.costumes),
                        navLink(h, "/about", msgs.nav.about)
                    ),
                h.a
                    .class(
                        "font-pixel bg-gold text-dark-blue shadow-pixel hover:shadow-pixel-hover px-6 py-3 text-[0.7rem] transition-all hover:-translate-x-0.5 hover:-translate-y-0.5"
                    )
                    .attr("href", "/login")
                    .children(msgs.logIn)
            )
        ),
        h.main(
            h.section
                .class(
                    "relative z-10 mx-auto grid min-h-[80vh] max-w-6xl grid-cols-1 items-center gap-16 px-8 py-16 lg:grid-cols-2"
                )
                .children(
                    h.div
                        .class("text-center lg:text-left")
                        .children(
                            h.span.class("mb-4 block text-5xl").children("🏢🏯🏡🏰"),
                            h.h1
                                .class(
                                    "font-pixel mb-6 text-2xl leading-relaxed text-white drop-shadow-[4px_4px_0_var(--color-dark-blue)] md:text-4xl"
                                )
                                .children(msgs.heroTitle),
                            h.p
                                .class(
                                    "mb-8 text-2xl leading-relaxed text-white drop-shadow-[2px_2px_0_rgba(0,0,0,0.3)]"
                                )
                                .children(msgs.heroTagline),
                            h.div
                                .class("flex flex-wrap justify-center gap-4 lg:justify-start")
                                .children(
                                    h.a
                                        .class(
                                            "font-pixel bg-gold text-dark-blue shadow-pixel hover:shadow-pixel-hover px-8 py-4 text-sm transition-all hover:-translate-x-0.5 hover:-translate-y-0.5 hover:bg-[#ffe44d]"
                                        )
                                        .attr("href", "/login")
                                        .children(msgs.startTrading),
                                    h.a
                                        .class(
                                            "font-pixel shadow-pixel hover:shadow-pixel-hover border-3 border-white bg-transparent px-8 py-4 text-sm text-white transition-all hover:-translate-x-0.5 hover:-translate-y-0.5 hover:bg-white/10"
                                        )
                                        .attr("href", "#features")
                                        .children(msgs.learnMore)
                                )
                        ),
                    h.div.class("flex justify-center").children(heroTower(h, shared.floors))
                ),
            h.section
                .class("relative z-10 mx-auto max-w-6xl scroll-mt-20 px-8 py-16 text-center")
                .attr("id", "features")
                .children(
                    h.h2
                        .class("font-pixel mb-12 text-2xl text-white drop-shadow-[3px_3px_0_var(--color-dark-blue)]")
                        .children(msgs.featuresHeading),
                    h.div
                        .class("grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-4")
                        .children(
                            features.map((feature) =>
                                h.div
                                    .class(
                                        "bg-card-bg shadow-pixel rounded-lg p-8 transition-all hover:-translate-x-1 hover:-translate-y-1 hover:shadow-[8px_8px_0_rgba(0,0,0,0.2)]"
                                    )
                                    .children(
                                        h.span.class("mb-4 block text-5xl").children(feature.icon),
                                        h.h3.class("font-pixel text-dark-blue mb-4 text-sm").children(feature.title),
                                        h.p
                                            .class("text-text-dark text-xl leading-relaxed")
                                            .children(feature.description)
                                    )
                            )
                        )
                ),
            // The tiles show the treasury's real counters, and the row is left
            // out until they land (or if the fetch fails): a front page must
            // never render blank tiles, and made-up numbers would be a claim.
            Option.match(stats, {
                onNone: () => null,
                onSome: (stats) => statTiles(h, msgs.stats, language, stats),
            }),
            h.section
                .class(
                    "bg-dark-blue/95 shadow-pixel-hover border-gold relative z-10 mx-auto mb-16 max-w-3xl rounded-2xl border-4 px-8 py-16 text-center"
                )
                .children(
                    h.h2.class("font-pixel text-gold mb-4 text-xl leading-relaxed").children(msgs.ctaHeading),
                    h.p.class("mb-8 text-2xl text-white").children(msgs.ctaBody),
                    h.a
                        .class(
                            "font-pixel bg-gold text-dark-blue shadow-pixel hover:shadow-pixel-hover inline-block px-10 py-5 text-base transition-all hover:-translate-x-0.5 hover:-translate-y-0.5 hover:bg-[#ffe44d]"
                        )
                        .attr("href", "/login")
                        .children(msgs.ctaButton)
                )
        ),
        h.footer.class("bg-dark-blue border-gold relative z-10 border-t-4").children(
            h.div.class("mx-auto grid max-w-6xl grid-cols-1 gap-12 px-8 py-12 md:grid-cols-4").children(
                h.div(
                    h.h4.class("font-pixel text-gold mb-4 text-sm").children("Tinyburg"),
                    h.p.class("text-lg leading-relaxed text-white/90").children(
                        msgs.footerAbout.before,
                        h.a
                            .class("text-gold hover:underline")
                            .attrs({
                                href: "https://github.com/leonitousconforti/tinyburg",
                                target: "_blank",
                                rel: "noopener",
                            })
                            .children(msgs.footerAbout.linkLabel),
                        msgs.footerAbout.after
                    )
                ),
                h.div(
                    h.h4.class("font-pixel text-gold mb-4 text-sm").children(msgs.quickLinks),
                    footerLink(h, "/trades", msgs.nav.browseTrades),
                    footerLink(h, "/bitizens", msgs.nav.bitizens),
                    footerLink(h, "/costumes", msgs.nav.costumes)
                ),
                h.div(
                    h.h4.class("font-pixel text-gold mb-4 text-sm").children(msgs.community),
                    footerLink(h, "/sponsors", msgs.sponsors)
                ),
                h.div(
                    h.h4.class("font-pixel text-gold mb-4 text-sm").children(msgs.legal),
                    footerLink(h, "/privacy", msgs.privacyPolicy),
                    footerLink(h, "/terms", msgs.termsOfService)
                )
            ),
            h.div
                .class("mx-auto max-w-6xl border-t border-white/10 px-8 py-6 text-center")
                .children(h.p.class("text-base text-white/70").children(msgs.copyright))
        )
    );
};

export const HomePageNoDeps = Html.component({
    name: "HomePage",
    props: S.Struct({ language: Language }),
    model: S.Null,
    message: S.Never,
    queries: { stats: { query: GetStats, args: () => ({}) } },
}).make({
    init: () => null,
    update: ($) => $.model,
    view: (h) => {
        const { language } = h.props;
        const msgs = messagesFor(language);
        return homeView(h, msgs.home, msgs.shared, language, AsyncResult.value(h.queries.stats));
    },
});

export const HomePage = HomePageNoDeps.pipe(Component.provide(GetStats.layer.pipe(Layer.provide(Treasury.layer))));
