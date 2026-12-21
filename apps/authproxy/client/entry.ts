import "./styles/global.css";

import { Effect, Layer } from "effect";

import * as Hydration from "@tinyburg/shared-ui/Hydration";

import { App } from "./App.ts";
import { AppRoute } from "./routes.ts";

Hydration.layer(App).pipe(Layer.provide(Hydration.browser(AppRoute)), Layer.launch, Effect.runFork);
