/**
 * The study's window onto other people's towers.
 *
 * social-circles never holds a Nimblebit auth key. It holds an OAuth grant
 * against tinyburg.app, and tinyburg.app (which does hold the key, and which
 * verified the player actually owns it) performs the pull. That is the whole
 * reason "sign in with tinyburg" was worth building: it replaces "the study bot
 * must be your in-game friend" with a scoped, revocable, auditable grant, and
 * removes the friend-list cap that put a hard ceiling on the old design.
 *
 * ## Tokens
 *
 * One grant per participant, used by the dashboard while they are here and by
 * the crawl hours later. They share it because an exchange ends the access
 * token the previous one yielded, so a token held on the side would stop
 * working at the next crawl.
 *
 * The provider rotates refresh tokens and detects reuse, so a stored token is
 * good for exactly one exchange, and losing the replacement means losing the
 * grant. For the same reason two exchanges for one participant never run at
 * once (two towers joined together, or one joined during a crawl, would
 * otherwise present the same token twice), and the access token one exchange
 * yields is reused until shortly before it expires.
 *
 * Rotation does not extend the grant. tinyburg.app honours a family for at
 * most 30 days from the sign in that started it, and no longer than that
 * participant's tinyburg.app session lasted. After that the refresh is refused
 * like any dead grant, and the crawl stops asking until they sign in again.
 *
 * The remaining narrowing worth doing is upstream: `tinytower:pull_save` still
 * returns a whole save when the study only ever wants the friends list.
 */

import { Clock, Context, Effect, Layer, Option, Redacted, Result, Schema, Semaphore } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { HttpApiClient } from "effect/http-api";

import type { GamePlayerRef } from "../domain/graph.ts";
import type { PlayerId } from "../domain/model.ts";

import { PlayerIdSchema } from "@tinyburg/nimblebit-sdk/NimblebitConfig";
import { Api } from "@tinyburg/tinyburg-sdk/Sdk";
import * as OAuth from "@yielded/oauth/OAuth";

import { seal, unseal } from "../crypto.ts";
import { type GameId, READABLE_GAMES, gameInfo } from "../domain/games.ts";
import { GrantsRepository } from "../domain/grants.ts";
import { TinyburgClient } from "./tinyburg.ts";

/**
 * The scope the study asks for, re-exported from the game catalog so callers do
 * not have to know it is derived from the list of readable games.
 *
 * Two leaves per game rather than a whole `:read` branch, because the study has
 * no business with snapshots, gifts or visits. A save is still more than the
 * friends list it wants, so there is room for something narrower later.
 */
export { REQUIRED_SCOPE } from "../domain/games.ts";

/**
 * The study asked for a game the tinyburg api does not serve.
 *
 * Distinct from a tower being unavailable: nothing is wrong upstream and
 * retrying will not help, the api simply has no group for this game yet.
 *
 * @since 1.0.0
 * @category Errors
 */
export class GameNotServed extends Schema.Error<GameNotServed, { readonly brand: unique symbol }>(
    "@tinyburg/social-circles/GameNotServed"
)({
    _tag: Schema.tag("GameNotServed"),
    game: Schema.String,
    reason: Schema.String,
}) {}

/**
 * The stored grant cannot currently be turned into an access token.
 *
 * @since 1.0.0
 * @category Errors
 */
export class TowerGrantUnusable extends Schema.Error<TowerGrantUnusable, { readonly brand: unique symbol }>(
    "@tinyburg/social-circles/TowerGrantUnusable"
)({
    _tag: Schema.tag("TowerGrantUnusable"),
    tinyburgUserId: Schema.String,
    reason: Schema.String,
    /** Whether the grant is dead for good, as opposed to a transient outage. */
    permanent: Schema.Boolean,
}) {}

/**
 * A player's tower could not be read.
 *
 * @since 1.0.0
 * @category Errors
 */
export class TowerUnavailable extends Schema.Error<TowerUnavailable, { readonly brand: unique symbol }>(
    "@tinyburg/social-circles/TowerUnavailable"
)({
    _tag: Schema.tag("TowerUnavailable"),
    playerId: PlayerIdSchema,
    reason: Schema.String,
}) {}

/** How long before its stated expiry a held access token stops being reused. */
const EXPIRY_MARGIN_MILLIS = 60_000;

/** An access token held between calls, tied to the grant it was minted from. */
interface HeldToken {
    readonly ciphertext: string;
    readonly accessToken: string;
    readonly expiresAtMillis: number;
}

export class TinyburgTowers extends Context.Service<TinyburgTowers>()(
    "@tinyburg/social-circles/services/TinyburgTowers",
    {
        make: Effect.gen(function* () {
            const tinyburg = yield* TinyburgClient;
            const grants = yield* GrantsRepository;
            const httpClient = yield* HttpClient.HttpClient;

            // One process holds every exchange (the cluster is a single
            // runner), so an in-memory lock per user is the whole of the
            // coordination.
            const locks = new Map<string, Semaphore.Semaphore>();
            const lockFor = (tinyburgUserId: string): Semaphore.Semaphore => {
                const existing = locks.get(tinyburgUserId);
                if (existing !== undefined) return existing;
                const created = Semaphore.makeUnsafe(1);
                locks.set(tinyburgUserId, created);
                return created;
            };
            const held = new Map<string, HeldToken>();

            /**
             * Trades a stored refresh token for a short-lived access token, or
             * hands back the one the last exchange yielded while it is fresh.
             *
             * Only the provider refusing the grant itself (`invalid_grant`:
             * revoked, expired, or a spent token presented again) means the
             * grant is dead. Anything else, this client's own configuration
             * included, is treated as transient, so a provider blip or a bad
             * deploy does not evict every participant from the study.
             */
            const exchange = Effect.fnUntraced(function* (tinyburgUserId: string) {
                const grant = yield* grants.findLive(tinyburgUserId).pipe(Effect.catchCause(() => Effect.succeedNone));

                if (Option.isNone(grant)) {
                    held.delete(tinyburgUserId);
                    return yield* new TowerGrantUnusable({
                        tinyburgUserId,
                        reason: "no live towers grant is stored for this user",
                        permanent: true,
                    });
                }

                // Signing in again replaces the stored token, which is what
                // retires an access token held from the grant before it.
                const now = yield* Clock.currentTimeMillis;
                const current = held.get(tinyburgUserId);
                const spentCiphertext = grant.value.refreshTokenCiphertext;
                if (current?.ciphertext === spentCiphertext && current.expiresAtMillis > now) {
                    return current.accessToken;
                }

                const refreshToken = yield* unseal(spentCiphertext).pipe(
                    Effect.mapError(
                        () =>
                            new TowerGrantUnusable({
                                tinyburgUserId,
                                reason: "stored grant could not be unsealed",
                                permanent: true,
                            })
                    )
                );

                const token = yield* tinyburg.connected.pipe(
                    Effect.flatMap(({ client }) => client.refreshGrant({ refreshToken })),
                    Effect.flatMap(OAuth.tokens),
                    Effect.catch((error) =>
                        Effect.gen(function* () {
                            // The provider telling us this grant will never work
                            // again. Retrying it on a schedule would be pure noise.
                            const permanent = error._tag === "OAuthRejected";
                            if (permanent) {
                                held.delete(tinyburgUserId);
                                yield* Effect.ignore(
                                    grants.invalidate({ tinyburgUserId, ciphertext: spentCiphertext })
                                );
                            }
                            return yield* new TowerGrantUnusable({
                                tinyburgUserId,
                                reason: permanent
                                    ? "the provider refused the grant"
                                    : `token endpoint unavailable: ${error._tag}`,
                                permanent,
                            });
                        })
                    )
                );

                /**
                 * The provider rotates: the token we just spent is now dead and
                 * the response carries its replacement. Storing it is not
                 * optional bookkeeping, it is the difference between a grant
                 * that keeps working and one that trips reuse detection on the
                 * very next crawl and gets its whole family revoked.
                 *
                 * If the store fails we are in the worst spot available (the old
                 * token is spent, the new one is only in memory), so the grant is
                 * marked invalid rather than left to fail confusingly later. The
                 * user signs in again and gets a fresh family. A store that does
                 * not take because they signed in again meanwhile is no failure:
                 * their new grant stands, and this token is simply not kept.
                 */
                let ciphertext = spentCiphertext;
                if (token.refreshToken !== undefined) {
                    const rotated = yield* seal(Redacted.value(token.refreshToken)).pipe(
                        Effect.flatMap((refreshTokenCiphertext) =>
                            Effect.map(
                                grants.rotate({
                                    tinyburgUserId,
                                    spentCiphertext,
                                    refreshTokenCiphertext,
                                    scope: token.scope ?? grant.value.scope,
                                }),
                                (took) => (took ? Option.some(refreshTokenCiphertext) : Option.none<string>())
                            )
                        ),
                        Effect.result
                    );
                    if (Result.isFailure(rotated)) {
                        yield* Effect.logError(
                            "could not store a rotated refresh token, invalidating grant",
                            rotated.failure
                        );
                        yield* Effect.ignore(grants.invalidate({ tinyburgUserId, ciphertext: spentCiphertext }));
                    }
                    const stored = Result.isSuccess(rotated) ? rotated.success : Option.none<string>();
                    if (Option.isNone(stored)) {
                        held.delete(tinyburgUserId);
                        return Redacted.value(token.accessToken);
                    }
                    ciphertext = stored.value;
                }

                // tinyburg.app always states a lifetime; a token that came
                // without one is used once rather than trusted indefinitely.
                if (token.expiresIn === undefined) {
                    held.delete(tinyburgUserId);
                } else {
                    held.set(tinyburgUserId, {
                        ciphertext,
                        accessToken: Redacted.value(token.accessToken),
                        expiresAtMillis: now + token.expiresIn * 1000 - EXPIRY_MARGIN_MILLIS,
                    });
                }

                return Redacted.value(token.accessToken);
            });

            /**
             * Uninterruptible once it has the lock, because the dashboard runs
             * this in the visitor's own request: leaving the page between the
             * exchange and the store would otherwise lose the replacement.
             */
            const accessTokenFor = (tinyburgUserId: string) =>
                lockFor(tinyburgUserId).withPermits(1)(Effect.uninterruptible(exchange(tinyburgUserId)));

            /**
             * `makeWith` rather than `make` so the `HttpClient` captured when
             * this layer was built is the one used. `make` would re-require it
             * from context on every call, which pushes the dependency out into
             * every caller's type instead of keeping it an implementation
             * detail of this service.
             *
             * A `401` means the held token stopped working before its time (the
             * grant was revoked at tinyburg.app), so it is dropped and the next
             * call exchanges again, which is where a dead grant gets noticed.
             */
            const clientFor = (tinyburgUserId: string, accessToken: string) =>
                HttpApiClient.makeWith(Api, {
                    baseUrl: tinyburg.issuer,
                    httpClient: httpClient.pipe(
                        HttpClient.mapRequest(HttpClientRequest.bearerToken(accessToken)),
                        HttpClient.tap((response) =>
                            Effect.sync(() => {
                                if (response.status === 401) held.delete(tinyburgUserId);
                            })
                        )
                    ),
                });

            const actingFor = Effect.fnUntraced(function* (tinyburgUserId: string) {
                const accessToken = yield* accessTokenFor(tinyburgUserId);
                return yield* clientFor(tinyburgUserId, accessToken);
            });

            /**
             * The tinyburg api's groups for one game.
             *
             * The api exposes a pair of groups per game and both have the same
             * shape, but they are separate properties on the derived client, so
             * something has to turn a game id into the right pair. This is that
             * something, and it is the one place that knows which games the api
             * actually serves today.
             *
             * The six games beyond TinyTower and Classic have their groups
             * defined in `@tinyburg/tinyburg-sdk` but not yet added to `Api`, so
             * there is nothing here to return for them.
             */
            const groupsFor = (client: Effect.Success<ReturnType<typeof clientFor>>, game: GameId) => {
                switch (game) {
                    case "tinytower": {
                        return Option.some({
                            accounts: client.TinyTowerAccountsGroup,
                            tower: client.TinyTowerGroup,
                        });
                    }
                    case "tinytowerclassic": {
                        return Option.some({
                            accounts: client.TinyTowerClassicAccountsGroup,
                            tower: client.TinyTowerClassicGroup,
                        });
                    }
                    default: {
                        return Option.none<{
                            accounts: typeof client.TinyTowerAccountsGroup;
                            tower: typeof client.TinyTowerGroup;
                        }>();
                    }
                }
            };

            /**
             * Every account a user has proven they own, in every game the study
             * can read.
             *
             * This is the ownership check the old Google Form could not make. A
             * consent request for a tower that is not in this list is somebody
             * trying to enroll an account that is not theirs.
             *
             * One request per readable game. A game whose accounts group the api
             * does not serve is skipped rather than failing the lot: the visitor
             * should still see the towers that *can* be listed, and a game the
             * study cannot read has nothing to contribute anyway.
             */
            const linkedPlayers = Effect.fnUntraced(function* (tinyburgUserId: string) {
                const client = yield* actingFor(tinyburgUserId);

                const perGame = yield* Effect.forEach(READABLE_GAMES, (game) =>
                    Option.match(groupsFor(client, game.id), {
                        onNone: () => Effect.succeed<ReadonlyArray<GamePlayerRef>>([]),
                        onSome: (groups) =>
                            groups.accounts.ListAccounts().pipe(
                                Effect.map((linked) =>
                                    linked.map(({ playerId }): GamePlayerRef => ({ game: game.id, playerId }))
                                ),
                                Effect.mapError(
                                    (cause) =>
                                        new TowerGrantUnusable({
                                            tinyburgUserId,
                                            reason: `could not list linked ${game.name} accounts: ${String(cause)}`,
                                            permanent: false,
                                        })
                                )
                            ),
                    })
                );

                return perGame.flat();
            });

            /**
             * Pulls a tower's save through the provider.
             *
             * Returns the raw save string; decoding into a friends list is the
             * game catalog's job so this stays a thin transport seam.
             */
            const pullSave = Effect.fnUntraced(function* (options: {
                readonly tinyburgUserId: string;
                readonly game: GameId;
                readonly playerId: PlayerId;
            }) {
                const client = yield* actingFor(options.tinyburgUserId);

                const groups = yield* Option.match(groupsFor(client, options.game), {
                    onNone: () =>
                        new GameNotServed({
                            game: options.game,
                            reason: `the tinyburg api has no group for ${gameInfo[options.game].name}`,
                        }),
                    onSome: Effect.succeed,
                });

                return yield* groups.tower.PullSave({ params: { playerId: options.playerId } }).pipe(
                    Effect.map((save) => save.data),
                    Effect.mapError(
                        (cause) =>
                            new TowerUnavailable({
                                playerId: options.playerId,
                                reason: `pull failed: ${String(cause)}`,
                            })
                    )
                );
            });

            /**
             * Tells the provider a grant we no longer hold is over. Best effort:
             * our copy being gone is what actually stops us using it, so an
             * outage there does not hold up a sign in, a sign out or a deletion.
             */
            const revokeUpstream = (refreshTokenCiphertext: string) =>
                Effect.gen(function* () {
                    const token = yield* unseal(refreshTokenCiphertext);
                    const { client } = yield* tinyburg.connected;
                    yield* client.revoke({ token, tokenTypeHint: "refresh_token" });
                }).pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning("could not revoke a grant at the provider, our copy is already gone", cause)
                    )
                );

            /**
             * Keeps the grant a sign in yielded, in place of any before it.
             *
             * This and {@link releaseGrant} take the lock too, so an exchange in
             * flight cannot leave them naming a token that is already spent.
             */
            const storeGrant = (options: {
                readonly tinyburgUserId: string;
                readonly refreshToken: Redacted.Redacted;
                readonly scope: string;
            }) =>
                Effect.gen(function* () {
                    const { scope, tinyburgUserId } = options;
                    const replaced = yield* grants.findLive(tinyburgUserId);
                    const refreshTokenCiphertext = yield* seal(Redacted.value(options.refreshToken));
                    yield* grants.upsert({ tinyburgUserId, refreshTokenCiphertext, scope });
                    if (Option.isSome(replaced)) yield* revokeUpstream(replaced.value.refreshTokenCiphertext);
                }).pipe(Effect.uninterruptible, lockFor(options.tinyburgUserId).withPermits(1));

            /**
             * Lets go of a user's grant if nothing needs it any more, see
             * {@link GrantsRepository.releaseUnused}.
             */
            const releaseGrant = (tinyburgUserId: string) =>
                Effect.gen(function* () {
                    const released = yield* grants.releaseUnused(tinyburgUserId);
                    if (Option.isNone(released)) return;
                    held.delete(tinyburgUserId);
                    yield* revokeUpstream(released.value.refreshTokenCiphertext);
                }).pipe(Effect.uninterruptible, lockFor(tinyburgUserId).withPermits(1));

            return {
                linkedPlayers,
                pullSave,
                storeGrant,
                releaseGrant,
            };
        }),
    }
) {
    static readonly Default = Layer.effect(TinyburgTowers, TinyburgTowers.make);
}
