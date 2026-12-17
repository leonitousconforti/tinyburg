import type { SqlError } from "effect/sql";

import { Context, Effect, Layer, Option, Schema, SchemaGetter, SchemaTransformation } from "effect";
import { Model } from "effect/schema";
import { SqlClient, SqlModel, SqlSchema } from "effect/sql";

/**
 * The current API key in context, provided by middleware.
 *
 * @since 1.0.0
 * @category Tags
 */
export class CurrentApiKey extends Context.Service<CurrentApiKey, ApiKey>()(
    "@tinyburg/authproxy/model/CurrentApiKey"
) {}

/**
 * The key of the seeded API key that permits no scopes at all.
 *
 * @since 1.0.0
 * @category Constants
 */
export const NONE_API_KEY = "00000000-0000-0000-0000-000000000001";

/**
 * The key of the seeded public API key that carries the read-only scopes.
 *
 * @since 1.0.0
 * @category Constants
 */
export const READONLY_API_KEY = "00000000-0000-0000-0000-000000000002";

/**
 * What an API key looks like: a uuid, or one of the two seeded keys, which
 * carry no version digit and so are not uuids.
 *
 * @since 1.0.0
 * @category Models
 */
export const ApiKeyValue = Schema.Union([
    Schema.String.check(Schema.isUUID()),
    Schema.Literal(NONE_API_KEY),
    Schema.Literal(READONLY_API_KEY),
]);

/**
 * An API key in the authproxy system.
 *
 * @since 1.0.0
 * @category Models
 */
export class ApiKey extends Model.Class<ApiKey>("ApiKey")({
    id: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(Model.GeneratedByDb),
    revoked: Schema.Boolean.pipe(Model.FieldExcept(["insert"])),
    // An admin's revoke sets both. The owner can undo only their own.
    revokedByAdmin: Schema.Boolean.pipe(Model.FieldExcept(["insert"])),
    lastUsedAt: Model.DateTimeUpdateFromDate,
    createdAt: Model.DateTimeInsertFromDate,
    key: ApiKeyValue.pipe(Model.FieldExcept(["insert"])),
    scopes: Schema.UniqueArray(Schema.String).pipe(
        Schema.decodeTo(Schema.ReadonlySet(Schema.String), {
            encode: SchemaGetter.transform((set) => Array.from(set)),
            decode: SchemaGetter.transform((array) => new Set(array)),
        })
    ),
    description: Schema.OptionFromNullishOr(Schema.String, { onNoneEncoding: null }),
    ownerSub: Schema.OptionFromNullishOr(Schema.String.check(Schema.isUUID()), { onNoneEncoding: null }),
    rateLimitLimit: Schema.Int,
    // A BIGINT column, which the Postgres driver reads as a bigint
    rateLimitWindow: Schema.BigInt.pipe(
        Schema.decodeTo(
            Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
            SchemaTransformation.transform({ decode: Number, encode: BigInt })
        ),
        Schema.decodeTo(Schema.DurationFromMillis)
    ),
}) {}

/**
 * The repository for API keys.
 *
 * @since 1.0.0
 * @category Services
 */
export class Repository extends Context.Service<Repository>()("@tinyburg/authproxy/model/Repository", {
    make: Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        const repoByKey = yield* SqlModel.makeRepository(ApiKey, {
            spanPrefix: "@tinyburg/authproxy/model/Repository/ByKey",
            tableName: "api_keys",
            idColumn: "key",
        });

        const listAll = SqlSchema.findAll({
            Request: Schema.Void,
            Result: ApiKey.select,
            execute: () => sql`SELECT * FROM api_keys`,
        });

        const listForOwner = SqlSchema.findAll({
            Request: Schema.String.check(Schema.isUUID()),
            Result: ApiKey.select,
            execute: (ownerSub) => sql`
                SELECT * FROM api_keys
                WHERE owner_sub = ${ownerSub}
                ORDER BY created_at DESC
            `,
        });

        const countForOwner = SqlSchema.findOne({
            Request: Schema.String.check(Schema.isUUID()),
            Result: Schema.Struct({ count: Schema.Int }),
            execute: (ownerSub) => sql`
                SELECT COUNT(*)::int AS count FROM api_keys
                WHERE owner_sub = ${ownerSub}
            `,
        });

        /**
         * Inserts a key, or nothing when its owner already holds `maxKeys`. The
         * lock makes creates for one owner take turns. Without it, several at
         * once would all count the same keys and all pass.
         */
        const insertForOwner = (ownerSub: string, maxKeys: number, apiKey: typeof ApiKey.insert.Type) =>
            sql.withTransaction(
                Effect.gen(function* () {
                    yield* sql`SELECT pg_advisory_xact_lock(hashtext(${ownerSub}))`;
                    const { count } = yield* countForOwner(ownerSub);
                    return count < maxKeys ? Option.some(yield* repoByKey.insert(apiKey)) : Option.none();
                })
            );

        const findForOwner = SqlSchema.findOneOption({
            Request: Schema.Struct({ key: Schema.String.check(Schema.isUUID()), ownerSub: Schema.String }),
            Result: ApiKey.select,
            execute: ({ key, ownerSub }) => sql`
                SELECT * FROM api_keys
                WHERE key = ${key} AND owner_sub = ${ownerSub}
            `,
        });

        // An owner can neither undo an admin's revoke nor swap the key for
        // another, so these three change nothing about a key an admin revoked.

        const rotateForOwner = SqlSchema.findOneOption({
            Request: Schema.Struct({
                key: Schema.String.check(Schema.isUUID()),
                ownerSub: Schema.String,
            }),
            Result: ApiKey.select,
            execute: ({ key, ownerSub }) => sql`
                UPDATE api_keys SET key = gen_random_uuid()
                WHERE key = ${key} AND owner_sub = ${ownerSub} AND NOT revoked_by_admin
                RETURNING *
            `,
        });

        const setRevokedForOwner = SqlSchema.findOneOption({
            Request: Schema.Struct({
                key: Schema.String.check(Schema.isUUID()),
                ownerSub: Schema.String,
                revoked: Schema.Boolean,
            }),
            Result: ApiKey.select,
            execute: ({ key, ownerSub, revoked }) => sql`
                UPDATE api_keys SET revoked = ${revoked}
                WHERE key = ${key} AND owner_sub = ${ownerSub} AND (${revoked} OR NOT revoked_by_admin)
                RETURNING *
            `,
        });

        const deleteForOwner = SqlSchema.findOneOption({
            Request: Schema.Struct({ key: Schema.String.check(Schema.isUUID()), ownerSub: Schema.String }),
            Result: Schema.Struct({ key: Schema.String }),
            execute: ({ key, ownerSub }) => sql`
                DELETE FROM api_keys
                WHERE key = ${key} AND owner_sub = ${ownerSub} AND NOT revoked_by_admin
                RETURNING key::text
            `,
        });

        /** Writes only what it is given, so it cannot undo a change made at the same moment. */
        const changeByKey = SqlSchema.findOneOption({
            Request: Schema.Struct({
                key: ApiKeyValue,
                changes: Schema.Struct({
                    scopes: Schema.optionalKey(ApiKey.fields.scopes),
                    revoked: Schema.optionalKey(ApiKey.fields.revoked),
                    revokedByAdmin: Schema.optionalKey(ApiKey.fields.revokedByAdmin),
                    rateLimitLimit: Schema.optionalKey(ApiKey.fields.rateLimitLimit),
                    rateLimitWindow: Schema.optionalKey(ApiKey.fields.rateLimitWindow),
                }),
            }),
            Result: ApiKey.select,
            execute: ({ changes, key }) => sql`
                UPDATE api_keys SET ${sql.update(changes)}
                WHERE key = ${key}
                RETURNING *
            `,
        });

        /** Writes nothing else, so it cannot undo a change made since the key was read. */
        const touchLastUsedAt = (key: string): Effect.Effect<void, SqlError.SqlError, never> =>
            Effect.asVoid(sql`UPDATE api_keys SET last_used_at = NOW() WHERE key = ${key}`);

        const seededNoneApiKey = repoByKey.findById(NONE_API_KEY);
        const seededReadonlyApiKey = repoByKey.findById(READONLY_API_KEY);

        return {
            ...repoByKey,
            listAll,
            listForOwner,
            insertForOwner,
            findForOwner,
            rotateForOwner,
            setRevokedForOwner,
            deleteForOwner,
            changeByKey,
            touchLastUsedAt,

            /** The none API key will permit no scopes. */
            seededNoneApiKey,

            /** The default API key will permit all the read-only scopes. */
            seededReadonlyApiKey,
        };
    }),
}) {
    static readonly Live = Layer.effect(Repository, Repository.make);
}
