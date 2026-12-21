import { Schema as S } from "effect";
import { Command, Route, Router } from "effect/ui";

import { LinkableGame } from "./linkableGames.ts";

export const AppRoute = Route.union({
    Home: Route.make("/"),
    About: Route.make("/about"),
    // The oauth callback reports a failed sign in through the `error` query
    // parameter; the page opens saying so rather than pretending nothing happened.
    Login: Route.make("/login", { search: { returnTo: S.optional(S.String), error: S.optional(S.String) } }),
    Privacy: Route.make("/privacy"),
    Terms: Route.make("/terms"),
    Sponsors: Route.make("/sponsors"),
    Developers: Route.make("/developers"),
    DeveloperApps: Route.make("/developers/apps"),
    TowerMe: Route.make("/towers/@me"),
    TowerLink: Route.make("/towers/@link/:game", { params: { game: LinkableGame } }),
    // The oauth callback reports how connecting another provider went: `link` when
    // it worked, `error` when it did not. The page opens saying so either way.
    Account: Route.make("/account", { search: { link: S.optional(S.String), error: S.optional(S.String) } }),
    // The treasury's connect flow lands back on /trades with its outcome in the
    // query; the page opens saying how it went.
    Trades: Route.make("/trades", { search: { connected: S.optional(S.String), error: S.optional(S.String) } }),
    TradeDetail: Route.make("/trades/:tradeId", { params: { tradeId: S.String } }),
    Bitizens: Route.make("/bitizens"),
    Costumes: Route.make("/costumes"),
    NotFound: Route.make("/*"),
});
export type AppRoute = typeof AppRoute.Type;

/** Moves between the app's own pages. */
export const AppNavigation = Router.navigable(AppRoute);

/**
 * Leaves for the front page with a full load, once the session this tab was
 * using is over. Nothing the tab held for it survives that, the treasury's
 * access token included.
 */
export const leaveSession = Router.Load.make({ href: "/" }).pipe(Command.asNoop);
