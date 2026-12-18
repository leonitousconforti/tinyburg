import type { Html } from "effect/ui/html";

import type { NotFoundMessages } from "../messages/types.ts";

import { card } from "../ui/chrome.ts";

export const notFoundView = <M>(h: Html.H<M>, msgs: NotFoundMessages) =>
    h.div
        .class("relative z-10 flex min-h-screen flex-col items-center justify-center p-8")
        .children(
            h.div
                .class(card + " max-w-md text-center")
                .children(
                    h.h1.class("font-pixel text-dark-blue mb-4 text-lg").children(msgs.heading),
                    h.p.class("font-mono mb-6 text-xl text-gray-600").children(msgs.body),
                    h.a
                        .class(
                            "bg-dark-blue shadow-pixel hover:shadow-pixel-hover font-pixel inline-block rounded-lg px-6 py-4 text-[0.7rem] text-white no-underline transition-all hover:-translate-x-0.5 hover:-translate-y-0.5"
                        )
                        .attr("href", "/")
                        .children(msgs.backToLobby)
                )
        );
