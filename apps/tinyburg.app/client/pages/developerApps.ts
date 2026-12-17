import type { Html } from "effect/ui/html";

import type { DeveloperAppsMessages, SharedMessages } from "../messages/types.ts";

import { appBackLink } from "../ui/chrome.ts";

/**
 * Registering and listing OAuth applications has no api yet: the provider
 * reads clients straight from the database yet exposes no management
 * endpoints. The page says so rather than calling something that isn't there.
 */
export const developerAppsView = <M>(h: Html.H<M>, msgs: DeveloperAppsMessages, shared: SharedMessages) =>
    h.div
        .class("relative z-10 flex min-h-screen flex-col items-center p-8 pt-24")
        .children(
            appBackLink(h, "/", shared.backToHome),
            h.div
                .class("bg-card-bg shadow-pixel-hover border-gold w-full max-w-2xl rounded-2xl border-3 p-8")
                .children(
                    h.h1.class("font-pixel mb-6 text-lg text-gray-800").children(msgs.heading),
                    h.div
                        .class("rounded-lg border-2 border-dashed border-gray-300 p-8 text-center")
                        .children(
                            h.div.class("mb-3 text-4xl").children("🛠️"),
                            h.p.class("font-mono mb-1 text-2xl text-gray-600").children(msgs.comingSoon),
                            h.p.class("font-mono text-lg text-gray-500").children(msgs.comingSoonDetail)
                        ),
                    h.a
                        .class("font-mono text-sky-dark mt-6 inline-block text-lg hover:underline")
                        .attr("href", "/developers")
                        .children(msgs.readGuide)
                )
        );
