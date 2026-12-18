import { Layer, Schema as S } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, Head, Router, UiSchema } from "effect/ui";
import { Html, HtmlHead } from "effect/ui/html";

import type { TitleMessages } from "./messages/types.ts";

import { Language } from "@tinyburg/shared-ui/Internationalization";

import { GetSession, Self } from "./backend.ts";
import { messagesFor } from "./messages/index.ts";
import { AdminPage } from "./pages/admin.ts";
import { homeView } from "./pages/home.ts";
import { KeysPage } from "./pages/keys.ts";
import { loginView } from "./pages/login.ts";
import { notFoundView } from "./pages/notFound.ts";
import { AppRoute } from "./routes.ts";

const AppNavigation = Router.navigable(AppRoute);

export const AppMessage = UiSchema.TaggedEnum({
    ChangedRoute: { route: AppRoute },
    SettledSession: {},
    /** A page was told it is unauthorized, so the session ended somewhere else. */
    LostSession: {},
});

const RecheckSession = Command.make("RecheckSession", {}, () => GetSession.invalidate());

const AppDef = Html.component({
    name: "App",
    // The language is negotiated from `Accept-Language` by the server, which
    // ships its answer with the page. Nothing changes it afterwards.
    props: S.Struct({ route: AppRoute, language: Language }),
    model: S.Struct({ route: AppRoute }),
    message: AppMessage,
    queries: {
        session: {
            query: GetSession,
            args: () => ({}),
            onChange: (session) => (session.waiting ? undefined : AppMessage.SettledSession()),
        },
    },
});

const requiresSession = (route: AppRoute): boolean => route._tag === "Keys" || route._tag === "Admin";

/**
 * The keys and admin pages need a session, and the app cannot see its own
 * cookie: it waits for the answer already in flight, then either renders or
 * hands the visitor to login. Any failure counts as signed out, because a
 * gated page cannot render on a maybe.
 */
const gate = AppDef.update(($) => {
    const { route } = $.model;
    if (!requiresSession(route) || !AsyncResult.isFailure($.queries.session)) return $.model;

    // Without the outcome of an earlier step-up, which is old news by then.
    const returnTo = route._tag === "Admin" ? AppRoute.Admin.href() : AppRoute.print(route);
    return $.run(AppNavigation.Login.replace({ search: { returnTo } }).pipe(Command.asNoop));
});

const routeTitle = (route: AppRoute, titles: TitleMessages): string =>
    AppRoute.match(route, {
        Home: () => titles.home,
        Login: () => titles.login,
        Keys: () => titles.keys,
        Admin: () => titles.admin,
        NotFound: () => titles.notFound,
    });

export const AppNoDeps = AppDef.make({
    init: ($) => ({ route: $.props.route }),
    update: {
        ChangedRoute: ($, { route }) => $.combine(() => ({ route }), gate),
        SettledSession: gate,
        // The answer comes back through the query, and the gate acts on it.
        LostSession: ($) => $.run(RecheckSession.make().pipe(Command.asNoop)),
    },
    subscriptions: ({ model }) => [
        Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
    ],
    head: ({ model, props }) => [
        Head.title(routeTitle(model.route, messagesFor(props.language).titles)),
        HtmlHead.lang(props.language),
    ],
    view: (h, { route }) => {
        const { language } = h.props;
        const msgs = messagesFor(language);
        const session = AsyncResult.isSuccess(h.queries.session) ? h.queries.session.value : undefined;

        const page = AppRoute.match(route, {
            Home: () => homeView(h, msgs.home, session !== undefined),
            Login: ({ search }) => loginView(h, msgs.login, msgs.shared, search.returnTo, search.error),
            // A gated page renders nothing until the session answer lands;
            // the gate has already sent a signed out visitor to login.
            Keys: () =>
                session &&
                KeysPage(h, {
                    props: { language, displayName: session.displayName },
                    onEmit: { SignedOutElsewhere: () => AppMessage.LostSession() },
                }),
            Admin: ({ search }) =>
                session &&
                AdminPage(h, {
                    props: { language, error: search.error },
                    onEmit: { SignedOutElsewhere: () => AppMessage.LostSession() },
                }),
            NotFound: () => notFoundView(h, msgs.notFound, msgs.shared),
        });

        // Every url is a page of its own: going to another one replaces the
        // page outright, and it starts afresh.
        return h.div(h.div.key(AppRoute.print(route)).children(page));
    },
});

export const App = AppNoDeps.pipe(Component.provide(GetSession.layer.pipe(Layer.provide(Self.layer))));
