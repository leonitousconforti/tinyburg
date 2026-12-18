/**
 * Storage for the tinyburg.app `towers` grants that let the crawl run while the
 * user is away.
 *
 * The repository deals in sealed strings only. Sealing and unsealing live in
 * `crypto.ts`, and the plaintext refresh token exists nowhere but the moment of
 * use.
 */

import type { SqlError } from "effect/sql";

import { Array, Context, Effect, Layer, type Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { PlayerIdSchema } from "@tinyburg/nimblebit-sdk/NimblebitConfig";

import { lockUser } from "./consent.ts";
import { GameId } from "./games.ts";
import { TowerGrant } from "./model.ts";

export class GrantsRepository extends Context.Service<GrantsRepository>()(
    "@tinyburg/social-circles/domain/GrantsRepository",
    {
        make: Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;

            /**
             * Stores or replaces a user's grant.
             *
             * Upsert rather than insert because a user who reconnects gets a
             * fresh refresh token, and the old one is already worthless. Writing
             * a new row also clears `invalidated_at`, which is how reconnecting
             * puts a previously dead grant back into service.
             */
            const upsert = (options: {
                readonly tinyburgUserId: string;
                readonly refreshTokenCiphertext: string;
                readonly scope: string;
            }): Effect.Effect<void, SqlError.SqlError, never> =>
                sql`
                    INSERT INTO tower_grants (tinyburg_user_id, refresh_token_ciphertext, scope)
                    VALUES (${options.tinyburgUserId}, ${options.refreshTokenCiphertext}, ${options.scope})
                    ON CONFLICT (tinyburg_user_id) DO UPDATE
                    SET refresh_token_ciphertext = EXCLUDED.refresh_token_ciphertext,
                        scope = EXCLUDED.scope,
                        issued_at = NOW(),
                        invalidated_at = NULL
                `.pipe(Effect.asVoid);

            const findLive = SqlSchema.findOneOption({
                Request: Schema.String.check(Schema.isUUID()),
                Result: TowerGrant,
                execute: (tinyburgUserId) => sql`
                    SELECT * FROM tower_grants
                    WHERE tinyburg_user_id = ${tinyburgUserId} AND invalidated_at IS NULL
                `,
            });

            /**
             * Stores the refresh token the provider rotated `spentCiphertext`
             * into, and says whether it took. Only while the spent token is
             * still the stored one: a participant who signed in again in the
             * meantime holds a fresh grant, which the old family's successor
             * must not overwrite.
             */
            const rotate = (options: {
                readonly tinyburgUserId: string;
                readonly spentCiphertext: string;
                readonly refreshTokenCiphertext: string;
                readonly scope: string;
            }): Effect.Effect<boolean, SqlError.SqlError, never> =>
                Effect.map(
                    sql`
                        UPDATE tower_grants
                        SET refresh_token_ciphertext = ${options.refreshTokenCiphertext},
                            scope = ${options.scope},
                            issued_at = NOW()
                        WHERE tinyburg_user_id = ${options.tinyburgUserId}
                          AND refresh_token_ciphertext = ${options.spentCiphertext}
                          AND invalidated_at IS NULL
                        RETURNING id
                    `,
                    (rows) => rows.length > 0
                );

            /**
             * Marks a grant dead after the provider rejects it, as long as it
             * is still the grant whose token was rejected; a sign in that landed
             * in between is left alone.
             *
             * Without this the scheduler would retry a token the user revoked
             * upstream on every tick, forever, and the failure would look like a
             * transient outage rather than a decision the user made.
             */
            const invalidate = (options: {
                readonly tinyburgUserId: string;
                readonly ciphertext: string;
            }): Effect.Effect<void, SqlError.SqlError, never> =>
                sql`
                    UPDATE tower_grants
                    SET invalidated_at = NOW()
                    WHERE tinyburg_user_id = ${options.tinyburgUserId}
                      AND refresh_token_ciphertext = ${options.ciphertext}
                      AND invalidated_at IS NULL
                `.pipe(Effect.asVoid);

            /**
             * Deletes a user's grant if nothing needs it any more, and hands
             * back the token it held so the provider can be told.
             *
             * Two things need it: the crawl, for as long as one of their towers
             * is taking part, and the dashboard, which lists their towers for as
             * long as they are signed in.
             */
            const deleteUnused = SqlSchema.findOneOption({
                Request: Schema.String.check(Schema.isUUID()),
                Result: Schema.Struct({ refreshTokenCiphertext: Schema.String }),
                execute: (tinyburgUserId) => sql`
                    DELETE FROM tower_grants
                    WHERE tinyburg_user_id = ${tinyburgUserId}
                      AND NOT EXISTS (
                          SELECT 1 FROM consents
                          WHERE consents.tinyburg_user_id = tower_grants.tinyburg_user_id
                            AND consents.revoked_at IS NULL
                      )
                      AND NOT EXISTS (
                          SELECT 1 FROM sessions
                          WHERE sessions.sub = tower_grants.tinyburg_user_id
                            AND sessions.expires_at > NOW()
                      )
                    RETURNING refresh_token_ciphertext
                `,
            });
            const releaseUnused = (
                tinyburgUserId: string
            ): Effect.Effect<
                Option.Option<{ readonly refreshTokenCiphertext: string }>,
                SqlError.SqlError | Schema.SchemaError,
                never
            > => sql.withTransaction(Effect.andThen(lockUser(sql, tinyburgUserId), deleteUnused(tinyburgUserId)));

            /**
             * The user who can act for a player, if the study still holds a
             * usable grant for them.
             */
            const findUserForPlayer = SqlSchema.findOneOption({
                Request: Schema.Struct({ game: GameId, playerId: PlayerIdSchema }),
                Result: Schema.String,
                execute: ({ game, playerId }) =>
                    sql`
                        SELECT g.tinyburg_user_id
                        FROM tower_grants g
                        JOIN consents c ON c.tinyburg_user_id = g.tinyburg_user_id
                        WHERE c.game = ${game}
                          AND c.player_id = ${playerId}
                          AND c.revoked_at IS NULL
                          AND g.invalidated_at IS NULL
                        LIMIT 1
                    `.pipe(Effect.map(Array.map((row) => row["tinyburgUserId"]))),
            });

            return {
                upsert,
                rotate,
                findLive,
                invalidate,
                releaseUnused,
                findUserForPlayer,
            };
        }),
    }
) {
    static readonly Default = Layer.effect(GrantsRepository, GrantsRepository.make);
}
