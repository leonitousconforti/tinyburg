import type { Html } from "effect/ui/html";

import type { SharedMessages, SponsorsMessages } from "../messages/types.ts";

import { articleBackLink, articleHeading } from "../ui/chrome.ts";

interface Sponsor {
    readonly login: string;
    readonly name?: string;
}

// Hardcoded for now, edit these lists to update the page. Avatars and profile
// links are derived from the login, e.g. { login: "octocat", name: "The Octocat" }
const currentSponsors: Array<Sponsor> = [];
const pastSponsors: Array<Sponsor> = [];

const sponsorsUrl = "https://github.com/sponsors/leonitousconforti";
const profileUrl = (sponsor: Sponsor) => `https://github.com/${sponsor.login}`;
const avatarUrl = (sponsor: Sponsor, size: number) => `https://github.com/${sponsor.login}.png?size=${size}`;

const currentSponsorCard = <M>(h: Html.H<M>, sponsor: Sponsor) =>
    h.a
        .class(
            "shadow-pixel hover:shadow-pixel-hover hover:border-gold flex flex-col items-center gap-3 rounded-xl border-2 border-gray-200 bg-white p-4 text-center no-underline transition-all hover:-translate-x-0.5 hover:-translate-y-0.5"
        )
        .attrs({ href: profileUrl(sponsor), target: "_blank", rel: "noopener noreferrer" })
        .children(
            h.img
                .class("h-16 w-16 rounded-lg")
                .attrs({ src: avatarUrl(sponsor, 128), alt: "", width: "64", height: "64", loading: "lazy" }),
            h.span.class("font-mono text-xl wrap-break-word text-gray-800").children(sponsor.name ?? sponsor.login)
        );

const pastSponsorChip = <M>(h: Html.H<M>, sponsor: Sponsor) =>
    h.a
        .class(
            "shadow-pixel hover:shadow-pixel-hover flex items-center gap-2 rounded-lg border-2 border-gray-200 bg-white px-3 py-2 no-underline transition-all hover:-translate-x-0.5 hover:-translate-y-0.5"
        )
        .attrs({ href: profileUrl(sponsor), target: "_blank", rel: "noopener noreferrer" })
        .children(
            h.img
                .class("h-8 w-8 rounded")
                .attrs({ src: avatarUrl(sponsor, 64), alt: "", width: "32", height: "32", loading: "lazy" }),
            h.span.class("font-mono text-lg text-gray-800").children(sponsor.name ?? sponsor.login)
        );

export const sponsorsView = <M>(h: Html.H<M>, msgs: SponsorsMessages, shared: SharedMessages) =>
    h.div.class("relative min-h-screen px-4 py-16 sm:px-8 sm:py-20").children(
        articleBackLink(h, "/", shared.back),
        h.article.class("mx-auto max-w-3xl").children(
            h.header
                .class(
                    "border-gold to-sky-light/30 shadow-pixel rounded-t-2xl border-3 border-b-0 bg-linear-to-br from-white p-6 text-center sm:p-10"
                )
                .children(
                    h.span.class("mb-4 block text-6xl").children("💖"),
                    h.h1
                        .class("font-pixel text-dark-blue mb-2 text-base leading-relaxed sm:text-lg md:text-xl")
                        .children(msgs.title),
                    h.p.class("text-text-dark/80 text-xl").children(msgs.tagline)
                ),
            h.div
                .class(
                    "border-gold bg-card-bg shadow-pixel-hover divide-y-2 divide-gray-100 rounded-b-2xl border-3 border-t-0 p-6 sm:p-10"
                )
                .children(
                    h.section
                        .class("pb-8")
                        .children(
                            h.p.class("mb-6 text-xl leading-relaxed sm:text-xl").children(msgs.intro),
                            h.a
                                .class(
                                    "font-pixel shadow-pixel hover:shadow-pixel-hover inline-flex items-center gap-2 rounded-lg bg-[#ea4aaa] px-5 py-4 text-[0.65rem] text-white transition-all hover:-translate-x-0.5 hover:-translate-y-0.5 hover:bg-[#d43a99]"
                                )
                                .attrs({ href: sponsorsUrl, target: "_blank", rel: "noopener noreferrer" })
                                .children(h.span("💖"), ` ${msgs.becomeSponsor}`)
                        ),
                    h.section
                        .class("py-8")
                        .children(
                            articleHeading(h, msgs.currentHeading),
                            currentSponsors.length === 0
                                ? h.div
                                      .class("bg-sky-blue/10 border-sky-blue/20 rounded-xl border-2 p-6 text-center")
                                      .children(
                                          h.span.class("mb-3 block text-4xl").children("🌱"),
                                          h.p.class("text-xl leading-relaxed").children(msgs.noSponsors)
                                      )
                                : h.div
                                      .class("grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4")
                                      .children(currentSponsors.map((sponsor) => currentSponsorCard(h, sponsor)))
                        ),
                    pastSponsors.length > 0
                        ? h.section
                              .class("py-8")
                              .children(
                                  articleHeading(h, msgs.pastHeading),
                                  h.p.class("mb-4 text-xl leading-relaxed").children(msgs.pastBody),
                                  h.div
                                      .class("flex flex-wrap gap-3")
                                      .children(pastSponsors.map((sponsor) => pastSponsorChip(h, sponsor)))
                              )
                        : null,
                    h.section.class("pt-8").children(
                        articleHeading(h, msgs.otherWaysHeading),
                        h.p.class("mb-6 text-xl leading-relaxed").children(msgs.otherWaysBody),
                        h.div.class("flex flex-col gap-4 md:flex-row").children(
                            h.a
                                .class(
                                    "shadow-pixel hover:shadow-pixel-hover flex items-center justify-center gap-2 rounded-lg bg-[#24292e] px-5 py-3 text-lg text-white transition-all hover:-translate-x-0.5 hover:-translate-y-0.5 hover:bg-[#1a1e22]"
                                )
                                .attrs({
                                    href: "https://github.com/leonitousconforti/tinyburg",
                                    target: "_blank",
                                    rel: "noopener noreferrer",
                                })
                                .children(h.span("⭐"), ` ${msgs.starOnGithub}`),
                            h.a
                                .class(
                                    "bg-discord shadow-pixel hover:shadow-pixel-hover flex items-center justify-center gap-2 rounded-lg px-5 py-3 text-lg text-white transition-all hover:-translate-x-0.5 hover:-translate-y-0.5"
                                )
                                .attr("href", "https://discord.gg/tinyburg")
                                .children(h.span("💬"), ` ${msgs.joinDiscord}`)
                        )
                    )
                )
        )
    );
