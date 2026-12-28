import { Effect } from "effect";
import { SqlClient } from "effect/sql";

export default Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
        -- Set along with revoked when it was an admin who revoked the key. Kept
        -- apart because an owner may undo their own revoke, and not this one.
        ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS revoked_by_admin BOOLEAN NOT NULL DEFAULT FALSE;
    `
);
