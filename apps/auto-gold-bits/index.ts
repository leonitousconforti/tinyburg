import { Array, Config, ConfigProvider, Effect, Layer, Schema, type Types } from "effect";
import { FetchHttpClient } from "effect/http";

import { NodeCrypto, NodeRuntime, NodeServices } from "@effect/platform-node";
import { NimblebitAuth, NimblebitConfig } from "@tinyburg/nimblebit-sdk";
import { Bitizens, SyncItemType, TinyTower } from "@tinyburg/tinytower-sdk";

const ConfigProviderLive = ConfigProvider.fromEnv().pipe(ConfigProvider.nested("AUTOGOLDBITS"), ConfigProvider.layer);

const Live = Layer.merge(
    FetchHttpClient.layer,
    NimblebitAuth.layerTinyburgAuthProxyConfig({
        authKey: Config.Redacted("AUTHPROXY_AUTH_KEY"),
    })
).pipe(Layer.provideMerge(ConfigProviderLive), Layer.provide([NodeServices.layer, NodeCrypto.layerSecureRandom]));

const program = Effect.gen(function* () {
    const authenticatedPlayer = yield* NimblebitConfig.AuthenticatedPlayerConfig;

    // Get all the gifts sent to us
    const gifts = yield* TinyTower.social_getGifts(authenticatedPlayer);
    const bitizenGifts = Array.filter(gifts.gifts, (gift) => gift.type === SyncItemType.SyncItemType.Play);
    yield* Effect.logInfo(`Have ${gifts.total} gifts waiting, ${bitizenGifts.length} of which are bitizens to upgrade`);

    // For every bitizen gift...
    for (const bitizenGift of bitizenGifts) {
        yield* Effect.gen(function* () {
            const bitizen = yield* Schema.decodeEffect(Bitizens.Bitizen)(bitizenGift.contents);

            // oxlint-disable typescript/no-unsafe-type-assertion
            const mutableBitizen = bitizen as Types.DeepMutable<typeof bitizen>;
            mutableBitizen.attributes.skills.creative = 9;
            mutableBitizen.attributes.skills.food = 9;
            mutableBitizen.attributes.skills.recreation = 9;
            mutableBitizen.attributes.skills.retail = 9;
            mutableBitizen.attributes.skills.service = 9;

            // If they have a requested floor, set their dream job to that
            // floor. There is no meta for a friend without a cloud tower
            const friendMeta = yield* TinyTower.social_pullFriendMeta({
                ...authenticatedPlayer,
                friendId: bitizenGift.from,
            });

            if (friendMeta !== undefined && friendMeta.requestedFloorId !== -1) {
                mutableBitizen.dreamJobIndex = friendMeta.requestedFloorId;
            }

            // Send the upgraded bitizen back to the friend
            const encodedBitizen = yield* Schema.encodeEffect(Bitizens.Bitizen)(mutableBitizen);
            yield* TinyTower.social_sendItem({
                ...authenticatedPlayer,
                friendId: bitizenGift.from,
                itemType: SyncItemType.SyncItemType.Play,
                itemStr: `bit:${encodedBitizen}`,
            });

            // Finally, mark the gift as received so Nimblebit doesn't think we
            // still have it. If this fails the friend gets a second copy next
            // run, but doing it before the send could lose their bitizen
            yield* TinyTower.social_receiveGift({ ...authenticatedPlayer, giftId: bitizenGift.id });
        }).pipe(
            // One failed gift must not hold up the ones behind it. One that does
            // not decode may be from a newer game version, so it stays too
            Effect.catchCause((cause) =>
                Effect.logWarning(
                    `Gift ${bitizenGift.id} from ${bitizenGift.from} failed, leaving it for the next run`,
                    cause
                )
            )
        );
    }
});

program.pipe(Effect.provide(Live), NodeRuntime.runMain);
