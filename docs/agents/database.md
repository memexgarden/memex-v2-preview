# Backend and database

Use this file for backend code, edge functions, background workers, schema work, migrations, local resets, generated DB types, and production database safety.

## Gate

1. Reset only the local database, and only with `pnpm run db:reset`.
   Production is protected; never bypass the guard.
2. Use the deployment owner’s approved tools for production. Keep credentials outside the agent.
3. After a schema change, run `pnpm run gen:database:types` and include the
   generated types in the handoff.
4. A cloud function is a runtime-agnostic handler, a route in the
   `function-routes.json` of its feature and an entry in
   `server/functions/functions.json`. Handlers validate input and delegate to backend Logic; external
   calls go in Services and persistence in Storage.
5. An X API call made for a user follows the own-keys rule in
   [`server/src/features/twitter/AGENTS.md`](../../server/src/features/twitter/AGENTS.md).

## Read when it applies

- Edge function shape: [Writing code, Edge functions](../for-agents-internal/writing-code.mdx#edge-functions).
- Class roles and backend function handlers: [Architecture](code-architecture.md).
- Save, enrichment, indexing or embeddings: [`server/src/features/AGENTS.md`](../../server/src/features/AGENTS.md).
- Background worker runners: [`server/src/features/background-workers/AGENTS.md`](../../server/src/features/background-workers/AGENTS.md).
- Deployments of functions, migrations or Railway services: [deployments](../for-agents-internal/deployments/AGENTS.md).

## Migrations

- `server/database/migrations/` holds the SQL migrations,
  `server/database/seed/` the local seed data and
  `server/database/local.config.json` the local database ports, PostgREST
  settings and seed list.
  `20261217120000_baseline.sql` includes changes through 2026-12-17.
  Existing installs must finish the previous 118 migrations first. The runner
  verifies their ledger before recording the baseline without replaying SQL. Add each new migration
  with a timestamp after the newest file on `main`. `pnpm run check:migrations`
  refuses an earlier one, because installed databases would then run the files
  in a different order from new ones. If `main` gets a newer migration first,
  rename yours.
- `server/scripts/database/migrate.mjs` applies the files to every Memex
  database: hosted production, self-hosted installations and local
  development. It records each file with its SHA-256 in
  `memex_migrations.ledger` and stops when a recorded file has changed, so
  never edit a file that a database has recorded.
- A database migrated before the baseline has the schema but an empty
  `memex_migrations.ledger`, and the runner refuses it. Such a database is not
  converted in place: build a new one from the migrations and copy its data
  into it (production moves this way), or reset it locally.
- Core has no data admin: no admin functions or tables. The operator
  dashboard in the separate memex-admin repo queries the database over its own
  login. `user_profiles.is_admin` only marks feature flag admins; a trigger
  refuses client roles that change it.
- Users live only in Better Auth's `memex_auth` schema, which the migrations
  create; Memex Auth runs no DDL and refuses to start when Better Auth would
  need a schema change, so that change ships as a migration file. Reference
  users with `memex_auth."user"(id)`. There is no `auth` schema.
- Read the caller in SQL with `memex.request_user_id()`,
  `memex.request_role()`, `memex.request_claims()` and
  `memex.request_email()`. They read the token claims PostgREST and Realtime
  set.
- The database calls nobody: no `pg_net`, no URLs or secrets in database
  settings. Application work starts in the Node code that causes it, in
  that long-running process. Do not add job queues, `pg_notify` wake-ups or
  worker timers. Scheduled `pg_cron` jobs only run SQL.

## Local Reset Workflow

- `pnpm run db:reset` (runs `node server/launcher/cli.mjs reset`) is the only
  supported reset path and is strictly local-only. It removes the local
  launcher's Postgres data directory (`.cache/native-backend/data/postgres/pgdata`)
  and starts the local backend on a fresh database: auth schema, migrations,
  then seed data. Stored object-storage files, Qdrant data, and local
  credentials stay.

## Schema Changes

- If you change the schema, regenerate database types:

```sh
pnpm run gen:database:types
```

- Include generated type changes in the handoff and validate according to [validation](../for-agents-internal/validation/AGENTS.md).
