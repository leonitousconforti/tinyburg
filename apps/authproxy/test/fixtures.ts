/** What every test of the client starts from: the app opened at a url, and a visitor. */

import { Effect } from "effect";
import { Router } from "effect/ui";

import type { Language } from "@tinyburg/shared-ui/Internationalization";

import * as Testing from "@tinyburg/shared-ui/Testing";

import { AppRoute } from "../client/routes.ts";

const session = {
    id: "0b7c6a52-5c0e-4c43-9a0e-2f1c4a1f0f11",
    sub: "5a1f7f0e-0d0c-4a4e-8d3b-6b7f4c1d2e22",
    displayName: "Vera",
    avatarUrl: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    expiresAt: "2026-02-01T00:00:00.000Z",
    adminUntil: null,
};

export const signedIn: Testing.Network = { "GET /self/session": () => Response.json(session) };
export const signedOut: Testing.Network = { "GET /self/session": () => Testing.failure(401, "Unauthorized") };

/** Opens the app at `url`. See `Testing.layer` for the network and the history. */
export const provideApp = (url: string, network?: Testing.Network, history?: Router.History) =>
    Effect.provide(Testing.layer({ routes: AppRoute, url, network, history }));

/** The root component's props, as the server would give them. */
export const props = (language: Language = "en") =>
    Effect.map(Router.props(AppRoute), ({ route }) => ({ route, language }));
