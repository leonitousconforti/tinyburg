import { Array, Config, Effect, Match, Option, Order, Result, Schema, Stream } from "effect";

import type { BundleIdentifier } from "./games.ts";

import { S3 } from "@effect-aws/client-s3";
import { NodeStream } from "@effect/platform-node";
import { GooglePlayApi } from "@efffrida/gplayapi";

const bucketName = Config.String("SPACES_BUCKET");
const prefixFor = (bundleIdentifier: BundleIdentifier): string => `archivist/${bundleIdentifier}/`;
const keyFor = (options: {
    readonly bundleIdentifier: BundleIdentifier;
    readonly versionCode: number | bigint;
    readonly name: string;
}): string => `${prefixFor(options.bundleIdentifier)}${options.versionCode}/${options.name}`;

// Stored next to a version's files once they are all in. The files go up one
// at a time, so without it an interrupted version looks like a finished one
const completeMarker = ".complete";

/** The version to start archiving from: one that was interrupted, or else the one after the highest. */
export const firstUnarchivedVersion = Effect.fnUntraced(function* (bundleIdentifier: BundleIdentifier) {
    const s3 = yield* S3;
    const bucket = yield* bucketName;

    const pages = yield* s3
        .listObjectsV2Stream({
            Bucket: bucket,
            Prefix: prefixFor(bundleIdentifier),
            Delimiter: "/",
        })
        .pipe(Stream.runCollect);

    const commonPrefixes = Array.flatMap(pages, (page) => page.CommonPrefixes ?? []);
    const prefixes = Array.filterMap(commonPrefixes, (common) => Result.fromNullishOr(common.Prefix, () => void 0));

    const parsedNames = yield* Effect.all(
        Array.map(prefixes, (prefix) =>
            Schema.decodeUnknownEffect(
                Schema.TemplateLiteralParser([prefixFor(bundleIdentifier), Schema.BigIntFromString, "/"])
            )(prefix)
        )
    );

    const versionCodes = Array.map(parsedNames, ([_prefix, versionCode]) => versionCode);

    if (!Array.isReadonlyArrayNonEmpty(versionCodes)) {
        return 0n;
    }

    // Versions are archived in order, so only the highest is worth another go.
    // An unfinished one below it is one Google Play had stopped serving
    const highest = Array.max(versionCodes, Order.BigInt);
    const isComplete = yield* s3
        .headObject({
            Bucket: bucket,
            Key: keyFor({ bundleIdentifier, versionCode: highest, name: completeMarker }),
        })
        .pipe(
            Effect.as(true),
            Effect.catchTag("NotFound", () => Effect.succeed(false))
        );

    if (isComplete) {
        return highest + 1n;
    }

    yield* Effect.logWarning(`${bundleIdentifier} version ${highest} is only partly archived`);
    return highest;
});

export const archiveToS3 = Effect.fnUntraced(function* (options: {
    bundleIdentifier: BundleIdentifier;
    offerType: number;
    versionCode: number | bigint;
}) {
    const bucket = yield* bucketName;
    const streams = yield* GooglePlayApi.downloadToStreams(options.bundleIdentifier, options).pipe(
        Effect.catchNoSuchElement
    );

    if (Option.isNone(streams)) {
        return yield* Effect.logInfo(
            `No delivery data available for ${options.bundleIdentifier} version ${options.versionCode}`
        );
    }

    for (const { stream, integrity, size, name } of streams.value) {
        const checksumAlgorithm = Match.value(integrity).pipe(
            Match.when({ "SHA-1": Match.string }, () => "SHA1" as const),
            Match.when({ "SHA-256": Match.string }, () => "SHA256" as const),
            Match.exhaustive
        );

        const integrityBase64 = Match.value(integrity).pipe(
            Match.when({ "SHA-1": Match.string }, ({ "SHA-1": sha1Hash }) =>
                Buffer.from(sha1Hash, "hex").toString("base64")
            ),
            Match.when({ "SHA-256": Match.string }, ({ "SHA-256": sha256Hash }) =>
                Buffer.from(sha256Hash, "hex").toString("base64")
            ),
            Match.exhaustive
        );

        // A `getObject` whose body is never read holds on to its connection,
        // and the client stalls once it has 50 of those
        const maybeExistingUpload = yield* Effect.flatMap(S3, (s3) =>
            s3.headObject({
                Bucket: bucket,
                Key: keyFor({ ...options, name }),
                ChecksumMode: "ENABLED",
            })
        ).pipe(
            Effect.flatMap(Effect.succeedSome),
            Effect.catchTag("NotFound", () => Effect.succeedNone)
        );

        // If the upload already exists, let's just check its integrity
        if (Option.isSome(maybeExistingUpload)) {
            const existingUploadIntegrity = Match.value(integrity).pipe(
                Match.when({ "SHA-1": Match.string }, () => maybeExistingUpload.value.ChecksumSHA1),
                Match.when({ "SHA-256": Match.string }, () => maybeExistingUpload.value.ChecksumSHA256),
                Match.exhaustive
            );

            if (existingUploadIntegrity !== integrityBase64) {
                yield* Effect.logDebug(
                    `Integrity check for existing upload ${options.bundleIdentifier}/${name} version ${options.versionCode} failed`
                );
            } else {
                yield* Effect.logDebug(
                    `Integrity check for existing upload ${options.bundleIdentifier}/${name} version ${options.versionCode} passed`
                );
                continue;
            }
        }

        yield* S3.use((s3) =>
            s3.putObject({
                ACL: "private",
                Bucket: bucket,
                ContentLength: Number(size),
                Body: NodeStream.toReadableNever(stream),
                ChecksumAlgorithm: checksumAlgorithm,
                Key: keyFor({ ...options, name }),
                ...("SHA-1" in integrity ? { ChecksumSHA1: integrityBase64 } : {}),
                ...("SHA-256" in integrity ? { ChecksumSHA256: integrityBase64 } : {}),
            })
        );

        yield* Effect.logDebug(
            `Successfully uploaded ${options.bundleIdentifier}/${name} version ${options.versionCode} to S3`
        );
    }

    yield* S3.use((s3) =>
        s3.putObject({
            ACL: "private",
            Bucket: bucket,
            ContentLength: 0,
            Body: "",
            Key: keyFor({ ...options, name: completeMarker }),
        })
    );
});
