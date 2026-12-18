import type { Html } from "effect/ui/html";

import type { NotFoundMessages, SharedMessages } from "../messages/types.ts";

export const notFoundView = <M>(h: Html.H<M>, msgs: NotFoundMessages, shared: SharedMessages) =>
    h.main
        .class("relative z-10 flex min-h-screen flex-col items-center justify-center px-6 py-16 text-center")
        .children(
            h.div
                .class("tower tower--404 mb-10")
                .attr("aria-hidden", "true")
                .children(
                    h.div.class("floor roof").children("🏗️"),
                    h.div.class("floor food").children(shared.floors.food),
                    h.div.class("floor missing").children("404"),
                    h.div.class("floor recreation").children(shared.floors.recreation),
                    h.div.class("floor lobby").children(shared.floors.lobby)
                ),
            h.h1
                .class(
                    "font-pixel text-xl leading-relaxed text-white drop-shadow-[3px_3px_0_var(--color-dark-blue)] sm:text-3xl"
                )
                .children(msgs.heading),
            h.p
                .class("mt-4 max-w-md text-xl text-white drop-shadow-[2px_2px_0_rgba(0,0,0,0.3)] sm:text-2xl")
                .children(msgs.body),
            h.div
                .class("mt-10 flex flex-wrap justify-center gap-4")
                .children(
                    h.a
                        .class(
                            "font-pixel bg-gold text-dark-blue shadow-pixel hover:shadow-pixel-hover px-8 py-4 text-sm transition-all hover:-translate-x-0.5 hover:-translate-y-0.5 hover:bg-[#ffe44d]"
                        )
                        .attr("href", "/")
                        .children(msgs.goHome),
                    h.button
                        .class(
                            "font-pixel shadow-pixel hover:shadow-pixel-hover border-3 cursor-pointer border-white bg-transparent px-8 py-4 text-sm text-white transition-all hover:-translate-x-0.5 hover:-translate-y-0.5 hover:bg-white/10"
                        )
                        .attr("onclick", "history.back()")
                        .children(msgs.goBack)
                )
        );
