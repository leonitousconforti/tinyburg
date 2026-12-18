import { Layer, Schema as S } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, Head, Router, UiSchema } from "effect/ui";
import { Html, HtmlHead } from "effect/ui/html";

import type { TitleMessages } from "./messages/index.ts";

import { Language } from "@tinyburg/shared-ui/Internationalization";

import { User } from "../domain/models.ts";
import { Auth, GetSession, Treasury } from "./backend.ts";
import { messagesFor } from "./messages/index.ts";
import { aboutView } from "./pages/about.ts";
import { AccountPage } from "./pages/account.ts";
import { developerAppsView } from "./pages/developerApps.ts";
import { developersView } from "./pages/developers.ts";
import { HomePage } from "./pages/home.ts";
import { loginView } from "./pages/login.ts";
import { MarketPage } from "./pages/market.ts";
import { notFoundView } from "./pages/notFound.ts";
import { privacyView } from "./pages/privacy.ts";
import { sponsorsView } from "./pages/sponsors.ts";
import { termsView } from "./pages/terms.ts";
import { TowerLinkPage } from "./pages/towerLink.ts";
import { TowerMePage } from "./pages/towerMe.ts";
import { TradeDetailPage } from "./pages/tradeDetail.ts";
import { TradesPage } from "./pages/trades.ts";
import { AppNavigation, AppRoute } from "./routes.ts";
import { clouds } from "./ui/chrome.ts";

export const AppMessage = UiSchema.TaggedEnum({
    ChangedRoute: { route: AppRoute },
    FoundSignedIn: { user: User.json },
    FoundSignedOut: {},
    /** A page was told it is unauthorized, so the session ended somewhere else. */
    LostSession: {},
});

const RecheckSession = Command.make("RecheckSession", {}, () => GetSession.invalidate());

const AppDef = Html.component({
    name: "App",
    // The language is negotiated from `Accept-Language` by the server, which
    // ships its answer with the page. Nothing changes it afterwards.
    props: S.Struct({ route: AppRoute, language: Language }),
    // `user` is null until the session answer lands, and for a signed out
    // visitor. It is held here rather than read off the query in the view so
    // that its arrival is an update, which can animate.
    model: S.Struct({ route: AppRoute, user: S.NullOr(User.json) }),
    message: AppMessage,
    queries: {
        session: {
            query: GetSession,
            args: () => ({}),
            onChange: (session) =>
                AsyncResult.builder(session)
                    .onWaiting(() => undefined)
                    .onSuccess((user) => AppMessage.FoundSignedIn({ user }))
                    // Anything but an answer counts as signed out, because a
                    // gated page cannot render on a maybe.
                    .onFailure(() => AppMessage.FoundSignedOut())
                    .orElse(() => undefined),
        },
    },
});

const requiresSession = (route: AppRoute): boolean =>
    route._tag === "TowerMe" ||
    route._tag === "TowerLink" ||
    route._tag === "DeveloperApps" ||
    route._tag === "Account" ||
    route._tag === "Trades" ||
    route._tag === "TradeDetail";

const isShutOut = (route: AppRoute, session: AsyncResult.AsyncResult<unknown, unknown>): boolean =>
    requiresSession(route) && AsyncResult.isFailure(session);

/**
 * Gated pages need a session, and the app cannot see its own cookie: it waits
 * for the answer already in flight, then either renders or hands the visitor
 * to login.
 */
const gate = AppDef.update(($) => {
    const { route } = $.model;
    return isShutOut(route, $.queries.session)
        ? $.run(AppNavigation.Login.replace({ search: { returnTo: AppRoute.print(route) } }).pipe(Command.asNoop))
        : $.model;
});

/**
 * How deep a route sits under the front page. Every page below the front page
 * carries a back link, and this is the ladder those links walk back up: going
 * somewhere deeper is a different move than coming back out, and the animation
 * says which happened. The depths are stated rather than counted from the path
 * because the url does not carry the hierarchy: /account is reached from
 * /towers/@me despite sitting on one fewer path segment.
 */
const routeDepth = (route: AppRoute): number =>
    AppRoute.match(route, {
        Home: () => 0,
        About: () => 1,
        Login: () => 1,
        Privacy: () => 1,
        Terms: () => 1,
        Sponsors: () => 1,
        Developers: () => 1,
        TowerMe: () => 1,
        NotFound: () => 1,
        Trades: () => 1,
        Bitizens: () => 1,
        Costumes: () => 1,
        DeveloperApps: () => 2,
        TowerLink: () => 2,
        Account: () => 2,
        TradeDetail: () => 2,
    });

/** The view transition type for a move between pages, which `global.css` animates by. */
const direction = (from: AppRoute, to: AppRoute): "forward" | "backward" | "sibling" => {
    const descent = routeDepth(to) - routeDepth(from);
    return descent > 0 ? "forward" : descent < 0 ? "backward" : "sibling";
};

const changedRoute = AppDef.update("ChangedRoute", ($, { route }) =>
    $.combine(($) => {
        const next = $.evolve({ route });
        // A link within a page only scrolls it. And when the gate is about to
        // replace this route with login, login is the move to animate: the router
        // never settles a navigation made while a transition is starting
        // (Effect-TS/effect#12023), so it would neither scroll to the top nor
        // announce the page.
        return AppRoute.print(route) === AppRoute.print($.model.route) || isShutOut(route, $.queries.session)
            ? next
            : next.viewTransition([direction($.model.route, route)]);
    }, gate)
);

// The session answer is what turns a gated page from blank into its content.
// To the visitor that first paint is the page arriving, so it fades in like
// one instead of appearing between frames. Nothing else inside a page animates
// the document: towers landing or a panel opening would read as lag.
const foundSignedIn = AppDef.update("FoundSignedIn", ($, { user }) => {
    const signedIn = $.evolve({ user });
    return $.model.user === null && requiresSession($.model.route) ? signedIn.viewTransition(["reveal"]) : signedIn;
});

const routeTitle = (route: AppRoute, titles: TitleMessages): string =>
    AppRoute.match(route, {
        Home: () => titles.home,
        About: () => titles.about,
        Login: () => titles.login,
        Privacy: () => titles.privacy,
        Terms: () => titles.terms,
        Sponsors: () => titles.sponsors,
        Developers: () => titles.developers,
        DeveloperApps: () => titles.developerApps,
        TowerMe: () => titles.towerMe,
        TowerLink: () => titles.towerLink,
        Account: () => titles.account,
        Trades: () => titles.trades,
        TradeDetail: () => titles.tradeDetail,
        Bitizens: () => titles.bitizens,
        Costumes: () => titles.costumes,
        NotFound: () => titles.notFound,
    });

export const AppNoDeps = AppDef.make({
    init: ($) => ({ route: $.props.route, user: null }),
    update: {
        ChangedRoute: changedRoute,
        FoundSignedIn: foundSignedIn,
        FoundSignedOut: ($) => $.combine(($) => $.evolve({ user: null }), gate),
        // The answer comes back through the query, as either of the above.
        LostSession: ($) => $.run(RecheckSession.make().pipe(Command.asNoop)),
    },
    subscriptions: ({ model }) => [
        Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
    ],
    head: ({ model, props }) => [
        Head.title(routeTitle(model.route, messagesFor(props.language).titles)),
        HtmlHead.lang(props.language),
    ],
    view: (h, { route, user }) => {
        const { language } = h.props;
        const msgs = messagesFor(language);

        const page = AppRoute.match(route, {
            Home: () => HomePage(h, { props: { language } }),
            About: () => aboutView(h, msgs.about, msgs.shared),
            Login: ({ search }) => loginView(h, msgs.login, msgs.shared, search.returnTo, search.error),
            Privacy: () => privacyView(h),
            Terms: () => termsView(h),
            Sponsors: () => sponsorsView(h, msgs.sponsors, msgs.shared),
            Developers: () => developersView(h, msgs.developers, msgs.shared),
            DeveloperApps: () => developerAppsView(h, msgs.developerApps, msgs.shared),
            // These render nothing until the session answer lands; the gate
            // has already sent a signed out visitor to login.
            TowerMe: () =>
                user &&
                TowerMePage(h, {
                    props: { language, user },
                    onEmit: { SignedOutElsewhere: () => AppMessage.LostSession() },
                }),
            TowerLink: ({ params: { game } }) => user && TowerLinkPage(h, { props: { language, game } }),
            Account: ({ search: { error, link } }) =>
                user && AccountPage(h, { props: { language, user, link, error } }),
            Trades: ({ search: { connected, error } }) =>
                user && TradesPage(h, { props: { language, connected, error } }),
            TradeDetail: ({ params: { tradeId } }) => user && TradeDetailPage(h, { props: { language, tradeId } }),
            Bitizens: () => MarketPage(h, { props: { language, market: "bitizens" } }),
            Costumes: () => MarketPage(h, { props: { language, market: "costumes" } }),
            NotFound: () => notFoundView(h, msgs.notFound, msgs.shared),
        });

        // Every url is a page of its own: going to another one replaces the
        // page outright, and it starts afresh.
        return h.div(clouds(h), h.div.key(AppRoute.print(route)).children(page));
    },
});

// The treasury client is provided here as well as by the pages that use it, so
// that they all share this one: it holds the tab's access token, which each
// visit to a page would otherwise mint again.
export const App = AppNoDeps.pipe(
    Component.provide(Layer.merge(GetSession.layer.pipe(Layer.provide(Auth.layer)), Treasury.layer))
);
