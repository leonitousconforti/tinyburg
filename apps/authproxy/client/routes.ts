import { Schema as S } from "effect";
import { Route } from "effect/ui";

export const AppRoute = Route.union({
    Home: Route.make("/"),
    // The oauth callback reports a failed sign in through the `error` query
    // parameter; the page opens saying so rather than pretending nothing happened.
    Login: Route.make("/login", { search: { returnTo: S.optional(S.String), error: S.optional(S.String) } }),
    Keys: Route.make("/keys"),
    // The elevation round trip reports a refusal through the `error` query
    // parameter; the page opens saying so rather than pretending nothing happened.
    Admin: Route.make("/admin", { search: { error: S.optional(S.String) } }),
    NotFound: Route.make("/*"),
});
export type AppRoute = typeof AppRoute.Type;

/**
 * The server-owned start of the sign-in round trip. A link to it needs
 * `rel="external"`: the router would otherwise take it for a page of the app.
 */
export const startLoginHref = (returnTo: string | undefined): string =>
    returnTo === undefined ? "/auth/login" : `/auth/login?returnTo=${encodeURIComponent(returnTo)}`;
