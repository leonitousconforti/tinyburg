import { type DateTime, Layer, Option, Schema as S } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Component, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import type { TowerMeMessages } from "../messages/types.ts";

import { Language, longDate } from "@tinyburg/shared-ui/Internationalization";
import { onSignedOut } from "@tinyburg/shared-ui/Requests";

import { User } from "../../domain/models.ts";
import { Api, GetLinkedTowers, type SessionUser } from "../backend.ts";
import { linkableGames } from "../linkableGames.ts";
import { messagesFor } from "../messages/index.ts";
import { AppRoute } from "../routes.ts";
import { appBackLink, card } from "../ui/chrome.ts";

export const TowerMePageMessage = UiSchema.TaggedEnum({
    /** The session ended somewhere else while this page was open. */
    FoundSignedOut: {},
});

export const TowerMePageEvents = UiSchema.TaggedEnum({ SignedOutElsewhere: {} });

const TowerMePageDef = Html.component({
    name: "TowerMePage",
    props: S.Struct({ language: Language, user: User.json }),
    model: S.Null,
    message: TowerMePageMessage,
    events: TowerMePageEvents,
    queries: {
        towers: {
            query: GetLinkedTowers,
            args: () => ({}),
            onChange: onSignedOut(TowerMePageMessage.FoundSignedOut),
        },
    },
});

/** A full-width row that leads somewhere else in the account. */
const navRow = <M>(h: Html.H<M>, href: string, emoji: string, title: string, detail: string) =>
    h.a
        .class(
            "shadow-pixel hover:shadow-pixel-hover hover:border-sky-blue flex w-full items-center gap-3 rounded-lg border-2 border-gray-300 bg-white p-4 no-underline transition-all hover:-translate-x-0.5 hover:-translate-y-0.5"
        )
        .attr("href", href)
        .children(
            h.span.class("text-2xl").attr("aria-hidden", "true").children(emoji),
            h.div
                .class("min-w-0")
                .children(
                    h.div.class("font-mono text-xl text-gray-800").children(title),
                    h.div.class("font-mono text-base text-gray-500").children(detail)
                ),
            h.span.class("font-pixel ml-auto shrink-0 text-[0.6rem] text-gray-500").children("→")
        );

const avatar = <M>(h: Html.H<M>, msgs: TowerMeMessages, user: SessionUser) =>
    Option.match(user.avatarUrl, {
        onSome: (avatarUrl) =>
            h.img
                .class("h-16 w-16 shrink-0 rounded-lg border-2 border-gray-300 bg-white object-cover")
                .attrs({ src: avatarUrl, alt: msgs.avatarAlt(user.displayName), referrerpolicy: "no-referrer" }),
        onNone: () =>
            h.div
                .class(
                    "bg-sky-blue font-pixel flex h-16 w-16 shrink-0 items-center justify-center rounded-lg border-2 border-gray-300 text-2xl text-white"
                )
                .attr("aria-hidden", "true")
                .children(user.displayName.charAt(0).toUpperCase() || "?"),
    });

/** The linked towers section, driven by the tinyburg api. */
const towerList = TowerMePageDef.fragment((h, msgs: TowerMeMessages) => {
    const { towers } = h.queries;

    const linked = (data: ReadonlyArray<{ readonly playerId: string; readonly createdAt: DateTime.Utc }>) =>
        data.length === 0
            ? h.div
                  .class("rounded-lg border-2 border-dashed border-gray-300 p-8 text-center")
                  .children(
                      h.div.class("mb-3 text-4xl").children("🏗️"),
                      h.p.class("font-mono mb-1 text-2xl text-gray-600").children(msgs.noTowers),
                      h.p.class("font-mono text-lg text-gray-500").children(msgs.noTowersDetail)
                  )
            : h.div.class("flex flex-col gap-4").children(
                  data.map((tower) =>
                      h.div
                          .key(tower.playerId)
                          .class("rounded-lg border-2 border-gray-300 bg-white p-4")
                          .children(
                              h.div.class("font-mono text-2xl tracking-[0.2em] text-gray-800").children(tower.playerId),
                              h.div
                                  .class("font-mono text-base text-gray-500")
                                  .children(msgs.linkedOn(longDate(h.props.language, tower.createdAt)))
                          )
                  )
              );

    return Option.match(AsyncResult.value(towers), {
        onSome: linked,
        onNone: () =>
            AsyncResult.isFailure(towers)
                ? h.p.class("font-mono text-xl text-red-700").children(msgs.towersLoadFailed)
                : h.p.class("font-mono text-xl text-gray-600").children(msgs.loadingTowers),
    });
});

export const TowerMePageNoDeps = TowerMePageDef.make({
    init: () => null,
    update: {
        // App owns the session and the navigation.
        FoundSignedOut: ($) => $.emit(TowerMePageEvents.SignedOutElsewhere()),
    },
    view: (h) => {
        const { user } = h.props;
        const { shared, towerMe: msgs } = messagesFor(h.props.language);

        return h.div.class("relative z-10 flex min-h-screen flex-col items-center p-8 pt-24").children(
            appBackLink(h, "/", shared.backToHome),
            h.div.class("flex w-full max-w-2xl flex-col gap-6").children(
                h.section.class(card).children(
                    h.div.class("flex flex-wrap items-center gap-4").children(
                        avatar(h, msgs, user),
                        h.div
                            .class("min-w-0 flex-1")
                            .children(
                                h.h1
                                    .class("font-pixel mb-2 text-lg wrap-break-word text-gray-800")
                                    .children(user.displayName),
                                h.p.class("font-mono text-xl text-gray-600").children(msgs.mayor)
                            ),
                        // A native form because signing out is a POST: the
                        // browser submits, the server revokes and answers
                        // with a redirect home.
                        h.form
                            .class("shrink-0")
                            .attrs({ method: "post", action: "/logout" })
                            .children(
                                h.button
                                    .class(
                                        "font-pixel bg-dark-blue/80 shadow-pixel hover:shadow-pixel-hover cursor-pointer rounded px-4 py-3 text-[0.7rem] text-white transition-all hover:-translate-x-0.5 hover:-translate-y-0.5"
                                    )
                                    .attr("type", "submit")
                                    .children(msgs.signOut)
                            )
                    )
                ),
                h.section.class(card).children(
                    h.div.class("mb-6 flex items-center justify-between gap-4").children(
                        h.h2.class("font-pixel text-lg text-gray-800").children(msgs.towersHeading),
                        h.div.class("flex shrink-0 flex-col items-end gap-2").children(
                            h.span.class("font-pixel text-[0.55rem] text-gray-500").children(msgs.linkATower),
                            h.div.class("flex flex-wrap justify-end gap-2").children(
                                linkableGames.map((game) =>
                                    h.a
                                        .class(
                                            "bg-gold shadow-pixel hover:shadow-pixel-hover font-pixel rounded-lg px-4 py-3 text-[0.7rem] text-gray-800 no-underline transition-all hover:-translate-x-0.5 hover:-translate-y-0.5"
                                        )
                                        .attr("href", AppRoute.TowerLink.href({ params: { game: game.id } }))
                                        .children(game.name)
                                )
                            )
                        )
                    ),
                    towerList(h, msgs)
                ),
                navRow(h, "/trades", "🤝", msgs.tradesRow.title, msgs.tradesRow.detail),
                navRow(h, "/account", "🔐", msgs.accountRow.title, msgs.accountRow.detail),
                navRow(h, "/developers/apps", "🛠️", msgs.developerRow.title, msgs.developerRow.detail)
            )
        );
    },
});

export const TowerMePage = TowerMePageNoDeps.pipe(
    Component.provide(GetLinkedTowers.layer.pipe(Layer.provide(Api.layer)))
);
