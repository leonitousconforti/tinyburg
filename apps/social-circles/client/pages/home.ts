import type { Html } from "effect/ui/html";

import type { HomeMessages } from "../messages/types.ts";

import { card, towerIcon } from "../ui/chrome.ts";

const point = <M>(h: Html.H<M>, title: string, body: string) =>
    h.div
        .class("flex flex-col gap-1")
        .children(
            h.h3.class("font-pixel text-[0.7rem] text-gray-800").children(title),
            h.p.class("font-mono text-lg text-gray-600").children(body)
        );

export const homeView = <M>(h: Html.H<M>, msgs: HomeMessages, signedIn: boolean) =>
    h.div.class("relative z-10 flex min-h-screen flex-col items-center justify-center gap-6 p-8").children(
        h.div.class("flex w-full max-w-2xl flex-col gap-6").children(
            h.div.class(card).children(
                h.div
                    .class("mb-6 flex items-center gap-4")
                    .children(
                        towerIcon(h, "text-dark-blue h-10 w-10 shrink-0"),
                        h.div(
                            h.h1.class("font-pixel text-dark-blue text-lg").children(msgs.title),
                            h.p.class("font-mono text-xl text-gray-600").children(msgs.tagline)
                        )
                    ),

                h.div
                    .class("flex flex-col gap-5")
                    .children(
                        point(h, msgs.permissionTitle, msgs.permissionBody),
                        point(h, msgs.connectionTitle, msgs.connectionBody),
                        point(h, msgs.botTitle, msgs.botBody)
                    ),

                h.div
                    .class("mt-8 flex flex-wrap gap-3")
                    .children(
                        signedIn
                            ? h.a
                                  .class(
                                      "bg-dark-blue shadow-pixel hover:shadow-pixel-hover font-pixel rounded-lg px-6 py-4 text-[0.7rem] text-white no-underline transition-all hover:-translate-x-0.5 hover:-translate-y-0.5"
                                  )
                                  .attr("href", "/towers")
                                  .children(msgs.yourTowers)
                            : h.a
                                  .class(
                                      "bg-dark-blue shadow-pixel hover:shadow-pixel-hover font-pixel rounded-lg px-6 py-4 text-[0.7rem] text-white no-underline transition-all hover:-translate-x-0.5 hover:-translate-y-0.5"
                                  )
                                  .attr("href", "/login")
                                  .children(msgs.signIn),
                        h.a
                            .class(
                                "font-pixel shadow-pixel hover:shadow-pixel-hover rounded-lg border-2 border-gray-300 bg-white px-6 py-4 text-[0.7rem] text-gray-700 no-underline transition-all hover:-translate-x-0.5 hover:-translate-y-0.5"
                            )
                            .attr("href", "/privacy")
                            .children(msgs.whatYoudShare)
                    )
            )
        )
    );
