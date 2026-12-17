import { Effect } from "effect";
import { SqlClient } from "effect/sql";

export default Effect.flatMap(SqlClient.SqlClient, (sql) =>
    Effect.all(
        [
            sql`
        -- The dashboard used to hold an access token of its own, which stopped
        -- working as soon as the crawl refreshed the same grant. It now goes
        -- through tower_grants like the crawl does.
        ALTER TABLE sessions
            DROP COLUMN IF EXISTS access_token_ciphertext,
            DROP COLUMN IF EXISTS access_token_expires_at;
        `,
            sql`
        -- A grant is held while its user has a tower taking part or is signed
        -- in. Withdrawing and signing out let go of it themselves; this is for
        -- the session that simply ran out, which is why it runs just after the
        -- session sweep. The provider is not told, but a grant does not last
        -- longer than 30 days there either.
        SELECT cron.schedule(
            'purge-unused-grants',
            '42 * * * *',
            $$DELETE FROM tower_grants
              WHERE NOT EXISTS (
                  SELECT 1 FROM consents
                  WHERE consents.tinyburg_user_id = tower_grants.tinyburg_user_id
                    AND consents.revoked_at IS NULL
              )
              AND NOT EXISTS (
                  SELECT 1 FROM sessions
                  WHERE sessions.sub = tower_grants.tinyburg_user_id
                    AND sessions.expires_at > NOW()
              )$$
        );
        `,
        ],
        { discard: true }
    )
);
