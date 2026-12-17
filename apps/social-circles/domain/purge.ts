/**
 * Erasure.
 *
 * Every operation here is idempotent and reports how much it actually removed,
 * because the purge workflow replays steps after a crash and the receipt it
 * writes has to be true the first time and every time after.
 */

import type { SqlError } from "effect/sql";

import { Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { PlayerIdSchema } from "@tinyburg/nimblebit-sdk/NimblebitConfig";

import { lockTower } from "./consent.ts";
import { GameId } from "./games.ts";
import { type PlayerId, PurgeReceipt } from "./model.ts";

export class PurgeRepository extends Context.Service<PurgeRepository>()(
    "@tinyburg/social-circles/domain/PurgeRepository",
    {
        make: Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;

            /**
             * How much of the graph mentions this player, counted before
             * anything is removed so the receipt can report real numbers.
             */
            const footprint = SqlSchema.findOneOption({
                Request: Schema.Struct({ game: GameId, playerId: PlayerIdSchema }),
                Result: Schema.Struct({ events: Schema.Int, edges: Schema.Int }),
                execute: ({ game, playerId }) => sql`
                    SELECT
                        (SELECT COUNT(*)::int FROM friendship_events fe
                         JOIN players p ON p.id IN (fe.from_player_id, fe.to_player_id)
                         WHERE fe.game = ${game} AND p.player_id = ${playerId}) AS events,
                        (SELECT COUNT(*)::int FROM current_friendships cf
                         WHERE cf.game = ${game}
                           AND (cf.from_player = ${playerId} OR cf.to_player = ${playerId})) AS edges
                `,
            });
            const countFootprint = (
                game: GameId,
                playerId: PlayerId
            ): Effect.Effect<
                { readonly events: number; readonly edges: number },
                SqlError.SqlError | Schema.SchemaError,
                never
            > =>
                Effect.map(
                    footprint({ game, playerId }),
                    Option.getOrElse(() => ({ events: 0, edges: 0 }))
                );

            /**
             * Removes the player and everything that references them.
             *
             * `friendship_events`, `friend_counts`, `crawl_state`, and
             * `consents` all cascade from `players`, so a single delete is
             * enough and cannot leave one table behind if the process dies
             * partway. Deleting an already-deleted player is a no-op.
             *
             * Leaves the player alone, and says so with `false`, when somebody
             * takes part with this tower: a new owner may have joined since the
             * previous one asked to leave. The lock is the one joining takes.
             */
            const erasePlayer = (game: GameId, playerId: PlayerId): Effect.Effect<boolean, SqlError.SqlError, never> =>
                sql.withTransaction(
                    Effect.gen(function* () {
                        yield* lockTower(sql, game, playerId);
                        const taken = yield* sql`
                            SELECT 1 FROM consents
                            WHERE game = ${game} AND player_id = ${playerId} AND revoked_at IS NULL
                        `;
                        if (taken.length > 0) return false;
                        yield* sql`DELETE FROM players WHERE game = ${game} AND player_id = ${playerId}`;
                        return true;
                    })
                );

            /**
             * Writes the proof of completion.
             *
             * Deliberately the last step: a receipt is a claim that everything
             * above it already happened.
             */
            const writeReceipt = (options: {
                readonly game: GameId;
                readonly playerId: PlayerId;
                readonly tinyburgUserId: string;
                readonly requestedAt: Date;
                readonly edgesRemoved: number;
                readonly eventsRemoved: number;
            }): Effect.Effect<void, SqlError.SqlError, never> =>
                sql`
                    INSERT INTO purge_receipts
                        (game, player_id, tinyburg_user_id, requested_at, edges_removed, events_removed)
                    VALUES (
                        ${options.game},
                        ${options.playerId},
                        ${options.tinyburgUserId},
                        ${options.requestedAt},
                        ${options.edgesRemoved},
                        ${options.eventsRemoved}
                    )
                `.pipe(Effect.asVoid);

            const receiptsFor = SqlSchema.findAll({
                Request: Schema.Struct({ game: Schema.String, playerId: Schema.String }),
                Result: PurgeReceipt,
                execute: ({ game, playerId }) => sql`
                    SELECT * FROM purge_receipts
                    WHERE game = ${game} AND player_id = ${playerId}
                    ORDER BY completed_at DESC
                `,
            });

            return {
                countFootprint,
                erasePlayer,
                writeReceipt,
                receiptsFor,
            };
        }),
    }
) {
    static readonly Default = Layer.effect(PurgeRepository, PurgeRepository.make);
}
