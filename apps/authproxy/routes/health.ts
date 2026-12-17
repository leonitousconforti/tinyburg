import { Config, Duration, Effect, Exit, Layer } from "effect";
import { HttpClient, HttpRouter, HttpServerResponse } from "effect/http";

import { NimblebitAuth, NimblebitConfig } from "@tinyburg/nimblebit-sdk";
import { TinyTower } from "@tinyburg/tinytower-sdk";

export const HealthCheckRoutesLive = Layer.unwrap(
    Effect.gen(function* () {
        const auth = yield* NimblebitAuth.NimblebitAuth;
        const httpClient = yield* HttpClient.HttpClient;

        const HealthCheck = yield* NimblebitAuth.NimblebitAuth.pipe(
            Effect.flatMap((auth) => auth.burnbot("tinytower")),
            Effect.flatMap(TinyTower.raffle_checkEnteredCurrent),
            Effect.provideService(HttpClient.HttpClient, httpClient),
            Effect.provideService(NimblebitAuth.NimblebitAuth, auth),
            Effect.as(HttpServerResponse.text("OK", { status: 200 })),
            Effect.tapError(Effect.logError),
            Effect.tapDefect(Effect.logError),
            Effect.orDie,
            // A failure is kept only long enough that checking again and again
            // does not call Nimblebit every time.
            Effect.cachedWithTTL((exit) => (Exit.isSuccess(exit) ? Duration.hours(1) : Duration.minutes(1)))
        );

        return HttpRouter.add("GET", "/healthz", HealthCheck);
    })
).pipe(
    Layer.provide([
        HttpRouter.disableLogger,
        NimblebitAuth.layerDirectConfig(
            Config.schema(NimblebitConfig.NimblebitAuthKeySchema, "TINYTOWER_NIMBLEBIT_AUTH_KEY")
        ),
    ])
);
