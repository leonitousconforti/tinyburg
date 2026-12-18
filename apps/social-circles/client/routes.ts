import { Schema as S } from "effect";
import { Route } from "effect/ui";

export const AppRoute = Route.union({
    Home: Route.make("/"),
    // The oauth callback reports a failed sign in through the `error` query
    // parameter; the page opens saying so rather than pretending nothing happened.
    Login: Route.make("/login", { search: { returnTo: S.optional(S.String), error: S.optional(S.String) } }),
    Towers: Route.make("/towers"),
    Privacy: Route.make("/privacy"),
    NotFound: Route.make("/*"),
});
export type AppRoute = typeof AppRoute.Type;

/**
 * The server-owned start of the sign-in round trip. A link to it needs
 * `rel="external"`: the router would otherwise take it for a page of the app.
 */
export const startLoginHref = (returnTo: string | undefined): string =>
    returnTo === undefined ? "/auth/login" : `/auth/login?returnTo=${encodeURIComponent(returnTo)}`;
