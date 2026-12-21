import type { Html } from "effect/ui/html";

import { Match } from "effect";

import type { LoginMessages, SharedMessages } from "../messages/types.ts";

import { classifyOAuthError } from "../oauthErrors.ts";
import { appBackLink } from "../ui/chrome.ts";
import { discordIcon, googleIcon } from "../ui/icons.ts";

/**
 * The server-owned start of the sign-in round trip. A link to it needs
 * `rel="external"`: the router would otherwise take it for a page of the app.
 */
const loginHrefFor = (provider: "google" | "discord", returnTo: string | undefined): string =>
    returnTo === undefined
        ? `/auth/${provider}/login`
        : `/auth/${provider}/login?returnTo=${encodeURIComponent(returnTo)}`;

/**
 * Sign in is a server round trip that lands back here with `?error=` when it
 * could not be completed. Cancelling is not a failure and does not read like
 * one; the rest differ only in what the visitor should try next.
 */
const problemFor = (msgs: LoginMessages, error: string): { readonly denied: boolean; readonly text: string } =>
    Match.value(classifyOAuthError(error)).pipe(
        Match.withReturnType<{ readonly denied: boolean; readonly text: string }>(),
        Match.when("denied", () => ({ denied: true, text: msgs.problems.denied })),
        Match.when("expired", () => ({ denied: false, text: msgs.problems.expired })),
        Match.when("failed", () => ({ denied: false, text: msgs.problems.failed })),
        Match.exhaustive
    );

const problemBanner = <M>(h: Html.H<M>, { denied, text }: ReturnType<typeof problemFor>) =>
    h.p
        .class(
            denied
                ? "font-mono border-sky-blue bg-sky-light/40 text-sky-dark mb-6 rounded-lg border-2 px-4 py-3 text-lg"
                : "font-mono mb-6 rounded-lg border-2 border-red-300 bg-red-50 px-4 py-3 text-lg text-red-700"
        )
        .attr("role", denied ? "status" : "alert")
        .children(text);

const perk = <M>(h: Html.H<M>, icon: string, text: string) =>
    h.div
        .class("text-dark-blue flex items-center gap-3 text-lg")
        .children(h.span.class("text-xl").children(icon), h.span(text));

export const loginView = <M>(
    h: Html.H<M>,
    msgs: LoginMessages,
    shared: SharedMessages,
    returnTo: string | undefined,
    error: string | undefined
) =>
    h.div.class("relative z-10 flex min-h-screen flex-col items-center justify-center p-8").children(
        appBackLink(h, "/", shared.backToHome),
        h.div.class("bg-card-bg shadow-pixel-hover border-gold w-full max-w-md rounded-2xl border-3 p-8").children(
            h.div
                .class("mb-8 text-center")
                .children(
                    h.h1.class("font-pixel mb-2 text-lg text-gray-800").children(msgs.heading),
                    h.p.class("font-mono text-xl text-gray-600").children(msgs.subheading)
                ),
            error !== undefined && problemBanner(h, problemFor(msgs, error)),
            h.div.class("flex flex-col gap-4").children(
                h.a
                    .class(
                        "shadow-pixel hover:shadow-pixel-hover hover:border-sky-blue flex w-full items-center justify-center gap-3 rounded-lg border-2 border-gray-300 bg-white px-6 py-4 font-mono text-xl text-gray-800 no-underline transition-all hover:-translate-x-0.5 hover:-translate-y-0.5"
                    )
                    .attrs({ href: loginHrefFor("google", returnTo), rel: "external" })
                    .children(googleIcon(h, "h-6 w-6 shrink-0"), h.span(msgs.continueWithGoogle)),
                h.a
                    .class(
                        "bg-discord shadow-pixel hover:shadow-pixel-hover flex w-full items-center justify-center gap-3 rounded-lg px-6 py-4 font-mono text-xl text-white no-underline transition-all hover:-translate-x-0.5 hover:-translate-y-0.5 hover:bg-[#4752c4]"
                    )
                    .attrs({ href: loginHrefFor("discord", returnTo), rel: "external" })
                    .children(discordIcon(h, "h-6 w-6 shrink-0"), h.span(msgs.continueWithDiscord))
            ),
            h.div
                .class("bg-sky-blue/10 border-sky-blue/20 mt-8 flex flex-col gap-2 rounded-lg border-2 p-4")
                .children(
                    perk(h, "🎯", msgs.perks.dreamJobs),
                    perk(h, "🤝", msgs.perks.trade),
                    perk(h, "🎨", msgs.perks.collect)
                ),
            h.div
                .class("mt-6 text-center")
                .children(
                    h.p
                        .class("text-text-dark/70 text-base")
                        .children(
                            msgs.agreeBefore,
                            h.a
                                .class("text-sky-dark no-underline hover:underline")
                                .attr("href", "/terms")
                                .children(msgs.termsOfService),
                            msgs.agreeAnd,
                            h.a
                                .class("text-sky-dark no-underline hover:underline")
                                .attr("href", "/privacy")
                                .children(msgs.privacyPolicy)
                        )
                )
        )
    );
