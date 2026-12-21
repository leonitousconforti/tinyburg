import type { Html } from "effect/ui/html";

import type { NotFoundMessages, SharedMessages } from "../messages/types.ts";

import { appBackLink, card } from "@tinyburg/shared-ui/Chrome";

export const notFoundView = <M>(h: Html.H<M>, msgs: NotFoundMessages, shared: SharedMessages) =>
    h.div
        .class("relative z-10 flex min-h-screen flex-col items-center justify-center p-8")
        .children(
            appBackLink(h, "/", shared.backToHome),
            h.div
                .class(card + " max-w-md text-center")
                .children(
                    h.h1.class("font-pixel mb-4 text-lg text-gray-800").children(msgs.heading),
                    h.p.class("font-mono text-xl text-gray-600").children(msgs.body)
                )
        );
