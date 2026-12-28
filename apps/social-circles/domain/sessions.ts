/**
 * Browser sessions for the dashboard.
 *
 * A session is what a completed "sign in with Tinyburg" round trip leaves
 * behind. It says who the visitor is and nothing more: acting for them at
 * tinyburg.app, which the dashboard does to list their towers, goes through the
 * grant in `tower_grants` like the crawl does.
 */

import type { SqlError } from "effect/sql";

import { Array, Context, DateTime, Duration, Effect, Layer, type Option, Schema } from "effect";
import { Model } from "effect/schema";
import { SqlClient, SqlModel, SqlSchema } from "effect/sql";

/**
 * @since 1.0.0
 * @category Models
 */
export class Session extends Model.Class<Session>("Session")({
    id: Schema.String.check(Schema.isUUID()).pipe(Model.FieldExcept(["insert"])),
    tokenHash: Model.Sensitive(Schema.String.check(Schema.isBase64Url())),
    sub: Schema.String.check(Schema.isUUID()),
    displayName: Schema.OptionFromNullishOr(Schema.String, { onNoneEncoding: null }),
    avatarUrl: Schema.OptionFromNullishOr(Schema.String, { onNoneEncoding: null }),
    createdAt: Model.DateTimeInsertFromDate,
    expiresAt: Schema.DateTimeUtcFromDate,
}) {}

/**
 * @since 1.0.0
 * @category Services
 */
export class SessionsRepository extends Context.Service<SessionsRepository>()(
    "@tinyburg/social-circles/domain/SessionsRepository",
    {
        make: Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;

            const sessions = yield* SqlModel.makeRepository(Session, {
                spanPrefix: "@tinyburg/social-circles/domain/SessionsRepository",
                tableName: "sessions",
                idColumn: "id",
            });

            const createSession = (options: {
                readonly sub: string;
                readonly displayName: Option.Option<string>;
                readonly avatarUrl: Option.Option<string>;
                readonly tokenHash: string;
                readonly expiresIn?: Duration.Input | undefined;
            }): Effect.Effect<Session, Schema.SchemaError | SqlError.SqlError, never> =>
                Effect.gen(function* () {
                    const now = yield* DateTime.now;
                    const newSession = yield* Session.insert
                        .makeEffect({
                            sub: options.sub,
                            displayName: options.displayName,
                            avatarUrl: options.avatarUrl,
                            tokenHash: options.tokenHash,
                            expiresAt: now.pipe(DateTime.addDuration(options.expiresIn ?? Duration.days(30))),
                        })
                        .pipe(Effect.mapError((issue) => new Schema.SchemaError(issue)));

                    return yield* sessions.insert(newSession);
                });

            const findSession = SqlSchema.findOneOption({
                Request: Schema.String,
                Result: Session.select,
                execute: (tokenHash) => sql`
                    SELECT * FROM sessions
                    WHERE token_hash = ${tokenHash} AND expires_at > NOW()
                `,
            });

            /** Ends a session, and says whose it was. */
            const revokeSessionByTokenHash = SqlSchema.findOneOption({
                Request: Schema.String,
                Result: Schema.String,
                execute: (tokenHash) =>
                    sql`
                        DELETE FROM sessions WHERE token_hash = ${tokenHash} RETURNING sub
                    `.pipe(Effect.map(Array.map((row) => row["sub"]))),
            });

            return {
                createSession,
                findSession,
                revokeSessionByTokenHash,
            };
        }),
    }
) {
    static readonly Default = Layer.effect(SessionsRepository, SessionsRepository.make);
}
