import { Array as Arr, Effect, Layer, Option, Schema as S } from "effect";
import { HttpApiClientError } from "effect/http-api";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, Query, UiHttpApi, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import type { TowersMessages } from "../messages/types.ts";

import { PlayerIdSchema } from "@tinyburg/nimblebit-sdk/NimblebitConfig";
import { Language, longDate } from "@tinyburg/shared-ui/Internationalization";
import { onSignedOut } from "@tinyburg/shared-ui/Requests";

import { Circle, SelfServiceApi, type TowerStatus } from "../../shared/api.ts";
import { GameId, GameIds, gamePlayerKey } from "../../shared/games.ts";
import { Self } from "../backend.ts";
import { messagesFor } from "../messages/index.ts";
import { banner, card, dangerButton, primaryButton, quietButton } from "../ui/chrome.ts";
import { GraphLayout, forceGraphLegend, forceGraphView, layout } from "../ui/forceGraph.ts";

/** Which tower a message is about. A friend code alone would be ambiguous. */
const TowerRef = S.Struct({ game: GameId, playerId: PlayerIdSchema });
type TowerRef = typeof TowerRef.Type;

const isFor = (tower: TowerRef, other: TowerRef | null): boolean =>
    other !== null && gamePlayerKey(tower) === gamePlayerKey(other);

// QUERIES

// Every read but the game catalog is stale at once. The page is entered again
// after a crawl may have landed, and they are cheap: what is held shows while
// it is refetched.

const endpoint = { api: SelfServiceApi, client: Self, group: "SelfServiceGroup" } as const;

export class GetTowers extends UiHttpApi.QueryService<GetTowers>()("social-circles/GetTowers", {
    ...endpoint,
    endpoint: "towers",
    staleTime: 0,
}) {}

/**
 * The game catalog, served rather than bundled. Names come from here, as does
 * whether a game can be joined at all.
 */
export class GetGames extends UiHttpApi.QueryService<GetGames>()("social-circles/GetGames", {
    ...endpoint,
    endpoint: "games",
    staleTime: "Infinity",
}) {}

/**
 * The laid-out graph. Laid out where it is fetched rather than in the view,
 * because the layout is a few hundred iterations of a force simulation, and a
 * render must not pay for that.
 */
export class GetGraph extends Query.Service<GetGraph>()("social-circles/GetGraph", {
    success: GraphLayout,
    error: UiHttpApi.schemas({ ...endpoint, endpoint: "graph" }).error,
    staleTime: 0,
}) {
    static readonly layer = this.toLayer(
        Effect.map(
            Self,
            (self) => () =>
                self.SelfServiceGroup.graph().pipe(
                    Effect.map(({ edges, nodes }) => layout(nodes, edges, GameIds)),
                    HttpApiClientError.wrap
                )
        )
    );
}

// COMMANDS

// The towers and the graph are what taking part changes, so either action
// refetches both.

export class Enroll extends UiHttpApi.CommandService<Enroll>()("social-circles/Enroll", {
    ...endpoint,
    endpoint: "enroll",
    runGroup: ["params"],
    invalidates: () => [GetTowers, GetGraph],
}) {}

export class OpenCircle extends UiHttpApi.CommandService<OpenCircle>()("social-circles/OpenCircle", {
    ...endpoint,
    endpoint: "circle",
    runGroup: ["params"],
}) {}

export class Withdraw extends UiHttpApi.CommandService<Withdraw>()("social-circles/Withdraw", {
    ...endpoint,
    endpoint: "withdraw",
    runGroup: ["params"],
    invalidates: () => [GetTowers, GetGraph],
}) {}

// COMPONENT

const TowersPageModel = S.Struct({
    notice: S.NullOr(S.String),
    problem: S.NullOr(S.String),

    // Withdrawing takes two clicks: the first arms the button, the second acts.
    // Erasure is not undoable, so it should not be one stray tap away.
    armedWithdraw: S.NullOr(TowerRef),

    // The circle currently expanded, if any.
    circle: S.NullOr(Circle),
});
type TowersPageModel = typeof TowersPageModel.Type;

const Problem = S.Literals(["enrollForbidden", "withdrawNotFound", "actionFailed"]);

export const TowersPageMessage = UiSchema.TaggedEnum({
    ClickedEnroll: { tower: TowerRef },
    SucceededEnroll: { crawled: S.Boolean },
    ClickedWithdraw: { tower: TowerRef },
    SucceededWithdraw: { eventsRemoved: S.Finite },
    FailedAction: { problem: Problem },

    ClickedCircle: { tower: TowerRef },
    SucceededCircle: { circle: Circle },
    ClickedHideCircle: {},

    /** The session ended somewhere else while this page was open. */
    FoundSignedOut: {},
});

export const TowersPageEvents = UiSchema.TaggedEnum({ SignedOutElsewhere: {} });

const TowersPageDef = Html.component({
    name: "TowersPage",
    props: S.Struct({ language: Language, displayName: S.Option(S.String) }),
    model: TowersPageModel,
    message: TowersPageMessage,
    events: TowersPageEvents,
    queries: {
        towers: {
            query: GetTowers,
            args: () => ({}),
            onChange: onSignedOut(TowersPageMessage.FoundSignedOut),
        },
        games: { query: GetGames, args: () => ({}) },
        graph: { query: GetGraph, args: () => ({}) },
    },
});

/** Starting an action clears whatever the last one had to say about itself. */
const starting = TowersPageDef.update(($) => $.evolve({ notice: null, problem: null, armedWithdraw: null }));

const clickedEnroll = TowersPageDef.update("ClickedEnroll", ($, { tower }) =>
    $.combine(starting).run(
        Enroll.make({ params: tower }).pipe(
            Command.match({
                onSuccess: ({ crawled }) => TowersPageMessage.SucceededEnroll({ crawled }),
                onFailure: (error) =>
                    error._tag === "Unauthorized"
                        ? TowersPageMessage.FoundSignedOut()
                        : TowersPageMessage.FailedAction({
                              problem: error._tag === "Forbidden" ? "enrollForbidden" : "actionFailed",
                          }),
            })
        )
    )
);

// First click arms, second acts. The armed state is per row, so arming one and
// clicking another does not delete the wrong tower.
const clickedWithdraw = TowersPageDef.update("ClickedWithdraw", ($, { tower }) =>
    isFor(tower, $.model.armedWithdraw)
        ? $.combine(starting).run(
              Withdraw.make({ params: tower }).pipe(
                  Command.match({
                      onSuccess: ({ eventsRemoved }) => TowersPageMessage.SucceededWithdraw({ eventsRemoved }),
                      onFailure: (error) =>
                          error._tag === "Unauthorized"
                              ? TowersPageMessage.FoundSignedOut()
                              : TowersPageMessage.FailedAction({
                                    problem: error._tag === "NotFound" ? "withdrawNotFound" : "actionFailed",
                                }),
                  })
              )
          )
        : $.evolve({ armedWithdraw: tower, problem: null })
);

const clickedCircle = TowersPageDef.update("ClickedCircle", ($, { tower }) =>
    $.combine(starting).run(
        OpenCircle.make({ params: tower }).pipe(
            Command.match({
                onSuccess: (circle) => TowersPageMessage.SucceededCircle({ circle }),
                onFailure: (error) =>
                    error._tag === "Unauthorized"
                        ? TowersPageMessage.FoundSignedOut()
                        : TowersPageMessage.FailedAction({ problem: "actionFailed" }),
            })
        )
    )
);

// VIEW

/** What to call a game. Falls back to the raw id if the catalog did not load. */
const nameOf = TowersPageDef.fragment(
    (h, game: GameId): string =>
        AsyncResult.getOrElse(h.queries.games, () => []).find((entry) => entry.id === game)?.name ?? game
);

const formatLastCrawled = (msgs: TowersMessages, language: Language, tower: TowerStatus): string =>
    Option.match(tower.lastCrawledAt, {
        onNone: () => msgs.notReadYet,
        onSome: (when) => msgs.lastRead(longDate(language, when)),
    });

/**
 * The sampling line.
 *
 * Shown on every enrolled tower rather than buried in the privacy page, because
 * "we kept 4 of your 27 friends" is the single most honest thing the study can
 * say about what its data actually is.
 */
const samplingLine = TowersPageDef.fragment((h, msgs: TowersMessages, tower: TowerStatus) => {
    const lastCrawled = formatLastCrawled(msgs, h.props.language, tower);
    return h.p
        .class("font-mono text-base text-gray-500")
        .children(
            tower.totalFriends === 0
                ? msgs.inTheStudy(lastCrawled)
                : msgs.circleSummary(tower.circleSize, tower.totalFriends, lastCrawled)
        );
});

const circleList = TowersPageDef.fragment((h, msgs: TowersMessages, circle: Circle) =>
    h.div
        .class("mt-3 rounded-lg border-2 border-gray-200 bg-white p-4")
        .children(
            h.div
                .class("mb-3 flex items-center justify-between gap-3")
                .children(
                    h.h3.class("font-pixel text-[0.7rem] text-gray-800").children(msgs.yourCircle),
                    h.button
                        .class(quietButton)
                        .attr("type", "button")
                        .on("click", TowersPageMessage.ClickedHideCircle())
                        .children(msgs.hide)
                ),
            circle.friends.length === 0
                ? h.p.class("font-mono text-lg text-gray-600").children(msgs.emptyCircle)
                : h.div
                      .class("flex flex-wrap gap-2")
                      .children(
                          circle.friends.map((friend) =>
                              h.span
                                  .class(
                                      "font-mono border-sky-blue bg-sky-light/30 text-sky-dark rounded border-2 px-2 py-1 text-lg"
                                  )
                                  .children(friend)
                          )
                      )
        )
);

const towerRow = TowersPageDef.fragment((h, msgs: TowersMessages, model: TowersPageModel, status: TowerStatus) => {
    const tower: TowerRef = { game: status.game, playerId: status.playerId };
    const joining = h.isRunning(Enroll, { params: tower });
    const busy = joining || h.isRunning(Withdraw, { params: tower }) || h.isRunning(OpenCircle, { params: tower });

    return h.div.class("flex flex-col gap-3 rounded-lg border-2 border-gray-200 bg-white/70 p-4").children(
        h.div
            .class("flex flex-wrap items-center justify-between gap-3")
            .children(
                h.span.class("font-pixel text-[0.8rem] text-gray-800").children(status.playerId),
                status.enrolled
                    ? h.span
                          .class(
                              "font-mono rounded border-2 border-green-300 bg-green-50 px-2 py-1 text-base text-green-700"
                          )
                          .children(msgs.takingPart)
                    : h.span
                          .class(
                              "font-mono rounded border-2 border-gray-300 bg-gray-50 px-2 py-1 text-base text-gray-600"
                          )
                          .children(msgs.notTakingPart)
            ),

        status.enrolled
            ? samplingLine(h, msgs, status)
            : h.p.class("font-mono text-base text-gray-500").children(msgs.joiningShares),

        h.div.class("flex flex-wrap gap-2").children(
            status.enrolled
                ? [
                      h.button
                          .class(primaryButton)
                          .attr("type", "button")
                          .disabled(busy)
                          .on("click", TowersPageMessage.ClickedCircle({ tower }))
                          .children(busy ? "..." : msgs.seeMyCircle),
                      h.button
                          .class(dangerButton)
                          .attrs({ type: "button", title: msgs.withdrawTitle })
                          .disabled(busy)
                          .on("click", TowersPageMessage.ClickedWithdraw({ tower }))
                          .children(
                              busy ? "..." : isFor(tower, model.armedWithdraw) ? msgs.reallyLeave : msgs.leaveAndDelete
                          ),
                  ]
                : h.button
                      .class(primaryButton)
                      .attr("type", "button")
                      .disabled(busy)
                      .on("click", TowersPageMessage.ClickedEnroll({ tower }))
                      .children(joining ? msgs.joining : msgs.takePart)
        ),

        model.circle !== null && isFor(tower, model.circle) && circleList(h, msgs, model.circle)
    );
});

/**
 * The graph.
 *
 * Drawn from every game at once rather than one picture per game, because the
 * point of it is the shape of somebody's whole circle. Games separate into their
 * own labelled clusters within the one canvas, since a friendship cannot cross
 * between them.
 */
const graphSection = TowersPageDef.fragment((h, msgs: TowersMessages) => {
    const drawn = (graph: GraphLayout) => {
        const games = Arr.dedupe(graph.nodes.map((node) => node.game));
        const summary = msgs.graphAlt(graph.nodes.length, graph.edges.length);

        return [
            games.length > 1 && forceGraphLegend(h, games, (game) => nameOf(h, game)),
            h.figure.class("m-0").children(
                forceGraphView(h, graph, {
                    nameOf: (game) => nameOf(h, game),
                    description: summary,
                    you: msgs.graphYou,
                }),
                h.figcaption.class("font-mono mt-2 text-center text-base text-gray-500").children(summary)
            ),
        ];
    };

    return h.section.class(card).children(
        h.h2.class("font-pixel mb-2 text-lg text-gray-800").children(msgs.graphHeading),
        h.p.class("font-mono mb-6 text-lg text-gray-500").children(msgs.graphBody),
        AsyncResult.value(h.queries.graph).pipe(
            Option.filter((graph) => graph.nodes.length > 0),
            Option.match({
                onNone: () => h.p.class("font-mono text-lg text-gray-600").children(msgs.graphEmpty),
                onSome: drawn,
            })
        )
    );
});

const towersSection = TowersPageDef.fragment((h, msgs: TowersMessages, model: TowersPageModel) => {
    /** One block per game, in catalog order, each headed by the game's name. */
    const byGame = (towers: ReadonlyArray<TowerStatus>) =>
        GameIds.filter((game) => towers.some((tower) => tower.game === game)).map((game) =>
            h.div.class("flex flex-col gap-3").children(
                h.h3.class("font-pixel text-[0.75rem] text-gray-700").children(nameOf(h, game)),
                towers.filter((tower) => tower.game === game).map((tower) => towerRow(h, msgs, model, tower))
            )
        );

    const list = (towers: ReadonlyArray<TowerStatus>) =>
        towers.length === 0
            ? h.div
                  .class("flex flex-col gap-3")
                  .children(
                      h.p.class("font-mono text-xl text-gray-600").children(msgs.noLinkedTowers),
                      h.p
                          .class("font-mono text-lg text-gray-500")
                          .children(
                              msgs.linkingExplains,
                              h.a
                                  .class("text-sky-dark underline")
                                  .attr("href", "https://tinyburg.app/towers/@me")
                                  .children(msgs.linkOne),
                              msgs.thenComeBack
                          )
                  )
            : h.div.class("flex flex-col gap-6").children(byGame(towers));

    return h.section.class(card).children(
        h.h2.class("font-pixel mb-2 text-lg text-gray-800").children(msgs.heading),
        h.p.class("font-mono mb-6 text-lg text-gray-500").children(msgs.headingBody),
        // The towers last read stay up while they are refetched, and when
        // refetching them fails.
        Option.match(AsyncResult.value(h.queries.towers), {
            onSome: list,
            onNone: () =>
                AsyncResult.isFailure(h.queries.towers)
                    ? h.p.class("font-mono text-xl text-red-700").children(msgs.loadFailed)
                    : h.p.class("font-mono text-xl text-gray-600").children(msgs.loading),
        })
    );
});

/**
 * The games the study lists but cannot read yet.
 *
 * Worth saying out loud rather than omitting: somebody who plays Pocket Planes
 * should learn that the study knows the game exists and cannot read it, instead
 * of wondering why their account never appears.
 */
const dormantNote = TowersPageDef.fragment((h, msgs: TowersMessages) => {
    const dormant = AsyncResult.getOrElse(h.queries.games, () => []).filter((game) => !game.readable);
    return (
        dormant.length > 0 &&
        h.p
            .class("font-mono text-center text-base text-white/70")
            .children(msgs.dormantGames(dormant.map((game) => game.name).join(", ")))
    );
});

export const TowersPageNoDeps = TowersPageDef.make({
    init: () => ({ notice: null, problem: null, armedWithdraw: null, circle: null }),
    update: {
        ClickedEnroll: clickedEnroll,
        SucceededEnroll: ($, { crawled }) => {
            const msgs = messagesFor($.props.language).towers;
            return $.evolve({ notice: crawled ? msgs.enrolledCrawled : msgs.enrolledPending });
        },
        ClickedWithdraw: clickedWithdraw,
        SucceededWithdraw: ($, { eventsRemoved }) =>
            $.evolve({
                notice: messagesFor($.props.language).towers.withdrawn(eventsRemoved),
                circle: null,
            }),
        FailedAction: ($, { problem }) => $.evolve({ problem: messagesFor($.props.language).towers[problem] }),

        ClickedCircle: clickedCircle,
        SucceededCircle: ($, { circle }) => $.evolve({ circle }),
        ClickedHideCircle: ($) => $.evolve({ circle: null }),

        // App owns the session and the navigation.
        FoundSignedOut: ($) => $.emit(TowersPageEvents.SignedOutElsewhere()),
    },
    view: (h, model) => {
        const msgs = messagesFor(h.props.language).towers;

        return h.div.class("relative z-10 flex min-h-screen flex-col items-center p-8 pt-24").children(
            h.div.class("flex w-full max-w-3xl flex-col gap-6").children(
                h.div.class("flex flex-wrap items-center justify-between gap-3").children(
                    h.h1.class("font-pixel text-dark-blue text-lg").children(
                        Option.match(h.props.displayName, {
                            onSome: (name) => msgs.namedSocialCircles(name),
                            onNone: () => msgs.yourSocialCircles,
                        })
                    ),
                    h.form
                        .attrs({ method: "post", action: "/logout" })
                        .children(h.button.class(quietButton).attr("type", "submit").children(msgs.signOut))
                ),
                model.notice !== null && banner(h, "notice", model.notice),
                model.problem !== null && banner(h, "problem", model.problem),
                graphSection(h, msgs),
                towersSection(h, msgs, model),
                dormantNote(h, msgs),
                h.p
                    .class("font-mono text-center text-lg text-white/80")
                    .children(
                        msgs.privacyPrefix,
                        h.a.class("text-gold underline").attr("href", "/privacy").children(msgs.privacyLink),
                        msgs.privacySuffix
                    )
            )
        );
    },
});

export const TowersPage = TowersPageNoDeps.pipe(
    Component.provide(
        Layer.mergeAll(
            GetTowers.layer,
            GetGames.layer,
            GetGraph.layer,
            OpenCircle.layer,
            Enroll.layer,
            Withdraw.layer
        ).pipe(Layer.provide(Self.layer))
    )
);
