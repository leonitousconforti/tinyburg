import { Config, ConfigProvider, Effect, Layer, Schema } from "effect";
import { FetchHttpClient } from "effect/http";

import { NodeCrypto, NodeRuntime, NodeServices } from "@effect/platform-node";
import { NimblebitAuth, NimblebitConfig } from "@tinyburg/nimblebit-sdk";
import { Bitizens, SyncItemType, TinyTower } from "@tinyburg/tinytower-sdk";

const ConfigProviderLive = ConfigProvider.fromEnv().pipe(ConfigProvider.nested("DOORMANCLONE"), ConfigProvider.layer);

const Live = Layer.merge(
    FetchHttpClient.layer,
    NimblebitAuth.layerTinyburgAuthProxyConfig({
        authKey: Config.Redacted("AUTHPROXY_AUTH_KEY"),
    })
).pipe(Layer.provideMerge(ConfigProviderLive), Layer.provide([NodeServices.layer, NodeCrypto.layerSecureRandom]));

const program = Effect.gen(function* () {
    const authenticatedPlayer = yield* NimblebitConfig.AuthenticatedPlayerConfig;

    const { total, visits } = yield* TinyTower.social_getVisits(authenticatedPlayer);
    yield* Effect.logInfo(`Have ${total} visits waiting`);

    for (const visit of visits) {
        yield* Effect.gen(function* () {
            const bitizen = yield* Schema.decodeEffect(Bitizens.Bitizen)(visit.contents);

            const encodedBitizen = yield* Schema.encodeEffect(Bitizens.Bitizen)(bitizen);

            yield* TinyTower.social_sendItem({
                ...authenticatedPlayer,
                friendId: visit.from,
                itemType: SyncItemType.SyncItemType.Play,
                itemStr: `bit:${encodedBitizen}`,
            });

            // If this fails the friend gets a second copy next run, but doing
            // it before the send could lose their bitizen
            yield* TinyTower.social_receiveGift({
                ...authenticatedPlayer,
                giftId: visit.id,
            });
        }).pipe(
            // One failed visit must not hold up the ones behind it. One that does
            // not decode may be from a newer game version, so it stays too
            Effect.catchCause((cause) =>
                Effect.logWarning(`Visit ${visit.id} from ${visit.from} failed, leaving it for the next run`, cause)
            )
        );
    }
});

program.pipe(Effect.provide(Live), NodeRuntime.runMain);
