import type { Html } from "effect/ui/html";

import type { DevelopersMessages, SharedMessages } from "../messages/types.ts";

import { API_SCOPES } from "../../shared/scopes.ts";
import { articleBackLink, articleHeading } from "../ui/chrome.ts";

// Endpoint urls always advertise the public site, matching the old
// server-rendered page which built them from the configured site origin.
const site = "https://tinyburg.app";

const endpointUrls = {
    jwks: `${site}/oauth/tinyburg/jwks`,
    discovery: `${site}/.well-known/openid-configuration`,
    authorization: `${site}/oauth/tinyburg/authorize`,
    token: `${site}/oauth/tinyburg/token`,
};

const featureCard = <M>(h: Html.H<M>, icon: string, title: string, description: string) =>
    h.div
        .class("bg-sky-blue/10 border-sky-blue/20 rounded-xl border-2 p-6 text-center")
        .children(
            h.span.class("mb-3 block text-4xl").children(icon),
            h.h3.class("font-pixel text-dark-blue mb-3 text-[0.65rem] leading-relaxed").children(title),
            h.p.class("text-lg sm:text-xl").children(description)
        );

export const developersView = <M>(h: Html.H<M>, msgs: DevelopersMessages, shared: SharedMessages) => {
    const endpoints = [
        { name: msgs.endpointNames.jwks, url: endpointUrls.jwks },
        { name: msgs.endpointNames.discovery, url: endpointUrls.discovery },
        { name: msgs.endpointNames.authorization, url: endpointUrls.authorization },
        { name: msgs.endpointNames.token, url: endpointUrls.token },
    ];

    // The OIDC scopes in the visitor's language; the api scopes as the apis
    // that enforce them describe them, which is the same tree the consent
    // screen reads, so a developer sees exactly the words a player will.
    const scopes = [
        { name: "openid", description: msgs.scopeDescriptions.openid },
        { name: "profile", description: msgs.scopeDescriptions.profile },
        ...API_SCOPES,
    ];

    const steps = [msgs.steps.logIn, msgs.steps.register, msgs.steps.point, msgs.steps.signIn];

    return h.div
        .class("relative min-h-screen px-4 py-16 sm:px-8 sm:py-20")
        .children(
            articleBackLink(h, "/", shared.back),
            h.article
                .class("mx-auto max-w-3xl")
                .children(
                    h.header
                        .class(
                            "border-gold to-sky-light/30 shadow-pixel rounded-t-2xl border-3 border-b-0 bg-linear-to-br from-white p-6 text-center sm:p-10"
                        )
                        .children(
                            h.span.class("mb-4 block text-6xl").children("🛠️"),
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
                                    articleHeading(h, msgs.signInHeading),
                                    h.p.class("mb-4 text-xl leading-relaxed sm:text-xl").children(msgs.signInBody),
                                    h.div
                                        .class("mt-6 grid grid-cols-1 gap-6 md:grid-cols-3")
                                        .children(
                                            featureCard(
                                                h,
                                                "🔐",
                                                msgs.features.standardOidc.title,
                                                msgs.features.standardOidc.description
                                            ),
                                            featureCard(
                                                h,
                                                "🪶",
                                                msgs.features.minimalScopes.title,
                                                msgs.features.minimalScopes.description
                                            ),
                                            featureCard(
                                                h,
                                                "🤝",
                                                msgs.features.playerConsent.title,
                                                msgs.features.playerConsent.description
                                            )
                                        )
                                ),
                            h.section
                                .class("py-8")
                                .children(
                                    articleHeading(h, msgs.gettingStartedHeading),
                                    h.div
                                        .class("mt-4 flex flex-col gap-4")
                                        .children(
                                            steps.map((step, index) =>
                                                h.div
                                                    .class(
                                                        "bg-gold/10 border-gold/30 flex flex-col items-center gap-5 rounded-xl border-2 p-4 md:flex-row"
                                                    )
                                                    .children(
                                                        h.span
                                                            .class(
                                                                "font-pixel bg-gold flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-base text-white"
                                                            )
                                                            .children(String(index + 1)),
                                                        h.div
                                                            .class("text-center md:text-left")
                                                            .children(
                                                                h.h3
                                                                    .class(
                                                                        "font-pixel text-dark-blue mb-1 text-[0.65rem]"
                                                                    )
                                                                    .children(step.title),
                                                                h.p
                                                                    .class("text-lg opacity-85 sm:text-xl")
                                                                    .children(step.description)
                                                            )
                                                    )
                                            )
                                        ),
                                    h.p.class("mt-6 text-xl leading-relaxed sm:text-xl").children(msgs.redirectNote)
                                ),
                            h.section
                                .class("py-8")
                                .children(
                                    articleHeading(h, msgs.endpointsHeading),
                                    h.p.class("mb-4 text-xl leading-relaxed sm:text-xl").children(msgs.endpointsBody),
                                    h.div
                                        .class("flex flex-col gap-3")
                                        .children(
                                            endpoints.map((endpoint) =>
                                                h.div
                                                    .class("rounded-lg border-2 border-gray-200 bg-white/50 p-4")
                                                    .children(
                                                        h.div
                                                            .class("font-pixel text-dark-blue mb-2 text-[0.55rem]")
                                                            .children(endpoint.name),
                                                        h.code
                                                            .class(
                                                                "font-mono text-base break-all text-gray-600 sm:text-lg"
                                                            )
                                                            .children(endpoint.url)
                                                    )
                                            )
                                        )
                                ),
                            h.section
                                .class("py-8")
                                .children(
                                    articleHeading(h, msgs.scopesHeading),
                                    h.div
                                        .class("flex flex-col gap-3")
                                        .children(
                                            scopes.map((scope) =>
                                                h.div
                                                    .class(
                                                        "flex flex-col gap-1 rounded-lg border-2 border-gray-200 bg-white/50 p-4 sm:flex-row sm:items-center sm:gap-4"
                                                    )
                                                    .children(
                                                        h.code
                                                            .class("font-mono text-lg text-gray-800 sm:text-xl")
                                                            .children(scope.name),
                                                        h.span
                                                            .class("text-lg text-gray-600 sm:text-xl")
                                                            .children(scope.description)
                                                    )
                                            )
                                        )
                                ),
                            h.section
                                .class("pt-8")
                                .children(
                                    articleHeading(h, msgs.readyHeading),
                                    h.p
                                        .class("mb-4 text-xl leading-relaxed sm:text-xl")
                                        .children(
                                            msgs.readyBefore,
                                            h.a
                                                .class(
                                                    "text-sky-dark decoration-sky-dark/30 hover:decoration-sky-dark underline decoration-2 underline-offset-2 transition-colors"
                                                )
                                                .attr("href", "https://discord.gg/tinyburg")
                                                .children(msgs.discordLinkLabel),
                                            msgs.readyAfter
                                        ),
                                    h.div
                                        .class("mt-6 flex flex-col gap-4 md:flex-row")
                                        .children(
                                            h.a
                                                .class(
                                                    "font-pixel bg-gold shadow-pixel hover:shadow-pixel-hover flex items-center justify-center gap-2 rounded-lg px-5 py-4 text-[0.7rem] text-gray-800 transition-all hover:-translate-x-0.5 hover:-translate-y-0.5"
                                                )
                                                .attr("href", "/developers/apps")
                                                .children(msgs.yourApplications),
                                            h.a
                                                .class(
                                                    "font-pixel bg-dark-blue/95 shadow-pixel hover:shadow-pixel-hover flex items-center justify-center gap-2 rounded-lg px-5 py-4 text-[0.7rem] text-white transition-all hover:-translate-x-0.5 hover:-translate-y-0.5"
                                                )
                                                .attrs({ href: endpointUrls.discovery, rel: "external" })
                                                .children(msgs.discoveryDocument)
                                        )
                                )
                        )
                )
        );
};
