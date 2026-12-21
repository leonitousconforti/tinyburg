import type { Html } from "effect/ui/html";

import type { LoginMessages, SharedMessages } from "../messages/types.ts";

import { appBackLink, card } from "@tinyburg/shared-ui/Chrome";
import { towerIcon } from "@tinyburg/shared-ui/Icons";

import { startLoginHref } from "../routes.ts";

/**
 * Sign in is a server round trip that lands back here with `?error=` when it
 * could not be completed. Cancelling is not a failure and does not read like
 * one; the rest differ only in what the visitor should try next.
 */
const problemFor = (msgs: LoginMessages, error: string): { readonly denied: boolean; readonly text: string } => {
    if (error === "oauth_denied") {
        return { denied: true, text: msgs.cancelled };
    }
    if (error === "invalid_oauth_cookies" || error === "invalid_oauth_callback") {
        return { denied: false, text: msgs.interrupted };
    }
    return { denied: false, text: msgs.failed };
};

const problemBanner = <M>(h: Html.H<M>, { denied, text }: ReturnType<typeof problemFor>) =>
    h.p
        .class(
            denied
                ? "font-mono border-sky-blue bg-sky-light/40 text-sky-dark mb-6 rounded-lg border-2 px-4 py-3 text-lg"
                : "font-mono mb-6 rounded-lg border-2 border-red-300 bg-red-50 px-4 py-3 text-lg text-red-700"
        )
        .attr("role", denied ? "status" : "alert")
        .children(text);

export const loginView = <M>(
    h: Html.H<M>,
    msgs: LoginMessages,
    shared: SharedMessages,
    returnTo: string | undefined,
    error: string | undefined
) =>
    h.div.class("relative z-10 flex min-h-screen flex-col items-center justify-center p-8").children(
        appBackLink(h, "/", shared.backToHome),
        h.div.class(card + " max-w-md").children(
            h.div
                .class("mb-8 text-center")
                .children(
                    h.h1.class("font-pixel mb-2 text-lg text-gray-800").children(msgs.heading),
                    h.p.class("font-mono text-xl text-gray-600").children(msgs.subheading)
                ),
            error !== undefined && problemBanner(h, problemFor(msgs, error)),
            h.a
                .class(
                    "bg-dark-blue shadow-pixel hover:shadow-pixel-hover flex w-full items-center justify-center gap-3 rounded-lg px-6 py-4 font-mono text-xl text-white no-underline transition-all hover:-translate-x-0.5 hover:-translate-y-0.5"
                )
                .attrs({ href: startLoginHref(returnTo), rel: "external" })
                .children(towerIcon(h, "h-6 w-6 shrink-0"), h.span(msgs.signInWithTinyburg)),
            h.p
                .class("font-mono mt-6 text-center text-lg text-gray-500")
                .children(
                    msgs.noAccountBefore,
                    h.a
                        .class("text-sky-dark underline")
                        .attr("href", "https://tinyburg.app/login")
                        .children(msgs.createAccountLink),
                    msgs.noAccountAfter
                )
        )
    );
