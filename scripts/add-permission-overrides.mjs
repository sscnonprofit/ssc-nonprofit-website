// Adds the nullable "user"."permissionOverrides" jsonb column that stores
// per-user permission grants and revocations ({ "grant": [...], "revoke": [...] }).
// NULL means the user simply has their role's default permissions, so existing
// accounts keep exactly the access they have today.
//
// Idempotent. Run: node --env-file=.env.local scripts/add-permission-overrides.mjs
import pg from "pg"

const connectionString = process.env.SSC_DATABASE_URL ?? process.env.DATABASE_URL ?? process.env.POSTGRES_URL
if (!connectionString) throw new Error("A PostgreSQL connection string is required")

const client = new pg.Client({ connectionString })
await client.connect()
try {
  await client.query('alter table "user" add column if not exists "permissionOverrides" jsonb')
  console.log('"user"."permissionOverrides": ready')
} finally {
  await client.end()
}
