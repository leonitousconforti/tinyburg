import { Effect } from "effect";

import { NodeRuntime } from "@effect/platform-node";
import { GooglePlayApi } from "@efffrida/gplayapi";

import { archiveToS3, firstUnarchivedVersion } from "./archive.ts";
import { bundleIdentifiers } from "./games.ts";
import { Live } from "./layers.ts";

Effect.gen(function* () {
    for (const bundleIdentifier of bundleIdentifiers) {
        const details = yield* GooglePlayApi.details(bundleIdentifier);
        const offerType = details.item?.offer.at(0)?.offerType ?? 1;

        const mostRecentPublishedVersionCode = details.item?.details?.appDetails?.versionCode ?? 0n;
        const firstUnarchivedVersionCode = yield* firstUnarchivedVersion(bundleIdentifier);

        if (firstUnarchivedVersionCode > mostRecentPublishedVersionCode) {
            yield* Effect.logInfo(`${bundleIdentifier} is up to date at version ${mostRecentPublishedVersionCode}`);
            continue;
        }

        yield* Effect.logInfo(
            `Archiving ${bundleIdentifier} versions ${firstUnarchivedVersionCode} through ${mostRecentPublishedVersionCode}`
        );

        for (
            let versionCode = firstUnarchivedVersionCode;
            versionCode <= mostRecentPublishedVersionCode;
            versionCode++
        ) {
            yield* archiveToS3({
                bundleIdentifier,
                offerType,
                versionCode,
            });
        }
    }
}).pipe(Effect.provide(Live), NodeRuntime.runMain);
