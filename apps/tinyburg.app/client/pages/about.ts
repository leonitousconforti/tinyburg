import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import type { AboutMessages, SharedMessages } from "../messages/types.ts";

import { articleBackLink, articleHeading } from "../ui/chrome.ts";
import { githubIcon } from "../ui/icons.ts";

const para = <M>(h: Html.H<M>, children: View.Children<M, never>) =>
    h.p.class("mb-4 text-xl leading-relaxed sm:text-xl").children(children);

const missionCard = <M>(h: Html.H<M>, icon: string, title: string, description: string) =>
    h.div
        .class("bg-sky-blue/10 border-sky-blue/20 rounded-xl border-2 p-6 text-center")
        .children(
            h.span.class("mb-3 block text-4xl").children(icon),
            h.h3.class("font-pixel text-dark-blue mb-3 text-[0.65rem] leading-relaxed").children(title),
            h.p.class("text-lg sm:text-xl").children(description)
        );

const step = <M>(h: Html.H<M>, index: number, title: string, description: string) =>
    h.div
        .class("bg-gold/10 border-gold/30 flex flex-col items-center gap-5 rounded-xl border-2 p-4 md:flex-row")
        .children(
            h.span
                .class(
                    "font-pixel bg-gold flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-base text-white"
                )
                .children(String(index)),
            h.div
                .class("text-center md:text-left")
                .children(
                    h.h3.class("font-pixel text-dark-blue mb-1 text-[0.65rem]").children(title),
                    h.p.class("text-lg opacity-85 sm:text-xl").children(description)
                )
        );

const faq = <M>(h: Html.H<M>, question: string, answer: View.Children<M, never>, last: boolean) =>
    h.div
        .class(
            last
                ? "rounded-lg border-2 border-gray-200 bg-white/50 p-5"
                : "mb-4 rounded-lg border-2 border-gray-200 bg-white/50 p-5"
        )
        .children(
            h.h3.class("font-pixel text-dark-blue mb-2 text-[0.6rem] leading-relaxed").children(question),
            h.p.class("text-lg sm:text-xl").children(answer)
        );

export const aboutView = <M>(h: Html.H<M>, msgs: AboutMessages, shared: SharedMessages) =>
    h.div.class("relative min-h-screen px-4 py-16 sm:px-8 sm:py-20").children(
        articleBackLink(h, "/", shared.back),
        h.article.class("mx-auto max-w-3xl").children(
            h.header
                .class(
                    "border-gold to-sky-light/30 shadow-pixel rounded-t-2xl border-3 border-b-0 bg-linear-to-br from-white p-6 text-center sm:p-10"
                )
                .children(
                    h.span.class("mb-4 block text-6xl").children("🏗️"),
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
                    h.section.class("pb-8").children(articleHeading(h, msgs.whatIsHeading), para(h, [msgs.whatIsBody])),
                    h.section
                        .class("py-8")
                        .children(
                            articleHeading(h, msgs.missionHeading),
                            h.div
                                .class("mt-4 grid grid-cols-1 gap-6 md:grid-cols-3")
                                .children(
                                    missionCard(
                                        h,
                                        "🎯",
                                        msgs.missions.findDreamJobbers.title,
                                        msgs.missions.findDreamJobbers.description
                                    ),
                                    missionCard(
                                        h,
                                        "🤝",
                                        msgs.missions.connectPlayers.title,
                                        msgs.missions.connectPlayers.description
                                    ),
                                    missionCard(
                                        h,
                                        "🎨",
                                        msgs.missions.collectEverything.title,
                                        msgs.missions.collectEverything.description
                                    )
                                )
                        ),
                    h.section
                        .class("py-8")
                        .children(
                            articleHeading(h, msgs.howHeading),
                            h.div
                                .class("mt-4 flex flex-col gap-4")
                                .children(
                                    step(h, 1, msgs.steps.signUp.title, msgs.steps.signUp.description),
                                    step(h, 2, msgs.steps.linkTower.title, msgs.steps.linkTower.description),
                                    step(h, 3, msgs.steps.browseTrade.title, msgs.steps.browseTrade.description),
                                    step(h, 4, msgs.steps.buildDream.title, msgs.steps.buildDream.description)
                                )
                        ),
                    h.section.class("py-8").children(
                        articleHeading(h, msgs.communityHeading),
                        para(h, [msgs.communityBody]),
                        h.div.class("mt-6 flex flex-col gap-4 md:flex-row").children(
                            h.a
                                .class(
                                    "bg-discord shadow-pixel hover:shadow-pixel-hover flex items-center justify-center gap-2 rounded-lg px-5 py-3 text-lg text-white transition-all hover:-translate-x-0.5 hover:-translate-y-0.5"
                                )
                                .attr("href", "https://discord.gg/tinyburg")
                                .children(h.span("💬"), ` ${msgs.joinDiscord}`),
                            h.a
                                .class(
                                    "shadow-pixel hover:shadow-pixel-hover flex items-center justify-center gap-2 rounded-lg bg-[#ff4500] px-5 py-3 text-lg text-white transition-all hover:-translate-x-0.5 hover:-translate-y-0.5"
                                )
                                .attrs({
                                    href: "https://reddit.com/r/tinytower",
                                    target: "_blank",
                                    rel: "noopener noreferrer",
                                })
                                .children(h.span("📱"), " r/tinytower")
                        )
                    ),
                    h.section.class("py-8").children(
                        articleHeading(h, msgs.openSourceHeading),
                        para(h, [msgs.openSourceBody]),
                        h.div.class("mt-2 flex flex-col gap-4 md:flex-row").children(
                            h.a
                                .class(
                                    "shadow-pixel hover:shadow-pixel-hover flex items-center justify-center gap-2 rounded-lg bg-[#24292e] px-5 py-3 text-lg text-white transition-all hover:-translate-x-0.5 hover:-translate-y-0.5 hover:bg-[#1a1e22]"
                                )
                                .attrs({
                                    href: "https://github.com/leonitousconforti/tinyburg",
                                    target: "_blank",
                                    rel: "noopener noreferrer",
                                })
                                .children(githubIcon(h, "h-5 w-5"), ` ${msgs.viewOnGithub}`),
                            h.a
                                .class(
                                    "shadow-pixel hover:shadow-pixel-hover flex items-center justify-center gap-2 rounded-lg bg-[#ea4aaa] px-5 py-3 text-lg text-white transition-all hover:-translate-x-0.5 hover:-translate-y-0.5 hover:bg-[#d43a99]"
                                )
                                .attr("href", "/sponsors")
                                .children(h.span("💖"), ` ${msgs.ourSponsors}`)
                        )
                    ),
                    h.section
                        .class("pt-8")
                        .children(
                            articleHeading(h, msgs.faqHeading),
                            faq(h, msgs.faqs.free.question, [msgs.faqs.free.answer], false),
                            faq(h, msgs.faqs.affiliated.question, [msgs.faqs.affiliated.answer], false),
                            faq(h, msgs.faqs.trades.question, [msgs.faqs.trades.answer], false),
                            faq(
                                h,
                                msgs.faqs.dataSafe.question,
                                [
                                    msgs.faqs.dataSafe.before,
                                    h.a
                                        .class(
                                            "text-sky-dark decoration-sky-dark/30 hover:decoration-sky-dark underline decoration-2 underline-offset-2 transition-colors"
                                        )
                                        .attr("href", "/privacy")
                                        .children(msgs.faqs.dataSafe.linkLabel),
                                    msgs.faqs.dataSafe.after,
                                ],
                                true
                            )
                        )
                )
        )
    );
