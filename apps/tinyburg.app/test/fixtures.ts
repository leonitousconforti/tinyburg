/** What every test of the client starts from: the app opened at a url, and a visitor. */

import { Effect } from "effect";
import { Router } from "effect/ui";

import type { Language } from "@tinyburg/shared-ui/Internationalization";

import * as Testing from "@tinyburg/shared-ui/Testing";

import { AppRoute } from "../client/routes.ts";

export const user = {
    id: "5a1f7f0e-0d0c-4a4e-8d3b-6b7f4c1d2e22",
    displayName: "Vera",
    avatarUrl: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    lastLoginAt: "2026-01-02T00:00:00.000Z",
};

export const signedIn: Testing.Network = { "GET /auth/session": () => Response.json(user) };
export const signedOut: Testing.Network = { "GET /auth/session": () => Testing.failure(401, "Unauthorized") };

/** What `/auth/token` answers a signed in visitor with, for the pages that call the treasury. */
export const accessToken: Testing.Network = {
    "GET /auth/token": () => Response.json({ access_token: "token", expires_in: 300 }),
};

/** Opens the app at `url`. See `Testing.layer` for the network and the history. */
export const provideApp = (url: string, network?: Testing.Network, history?: Router.History) =>
    Effect.provide(Testing.layer({ routes: AppRoute, url, network, history }));

/** The root component's props, as the server would give them. */
export const props = (language: Language = "en") =>
    Effect.map(Router.props(AppRoute), ({ route }) => ({ route, language }));
