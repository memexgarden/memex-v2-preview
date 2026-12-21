import { createHash } from 'node:crypto'
import {
    databaseVerifier,
    instanceAuthKey,
} from '../../services/railway/auth/credential.mjs'
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { Client as PgClient } from 'pg'

// Applies the SQL files of server/database/migrations to a Memex
// database and records each one in memex_migrations.ledger. Hosted, self-hosted
// and local databases all use this runner and this ledger.
//
// It connects as the database superuser. Without options it also prepares an
// installation: the logins of Memex Auth and PostgREST after the migrations,
// and a status file.
// `--migrations-only` applies the migrations alone, for a database whose
// logins are provisioned elsewhere (local development, hosted production).
// `--runtime-logins-only` provisions hosted split services after migrations,
// leaving existing Auth and PostgREST passwords unchanged.
// `--database-url <url>` takes precedence over MEMEX_DATABASE_URL.
const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(scriptDir, '../../..')
const argv = process.argv.slice(2)
const optionValue = (name) =>
    argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined
const migrationsOnly = argv.includes('--migrations-only')
const runtimeLoginsOnly = argv.includes('--runtime-logins-only')
if (runtimeLoginsOnly && migrationsOnly)
    throw new Error('Choose a single migration mode')
const migrationsDirectory = path.resolve(
    process.env.MEMEX_MIGRATIONS_DIR ??
        path.join(repoRoot, 'server/database/migrations'),
)
const databaseUrl =
    optionValue('--database-url') ??
    process.env.MEMEX_DATABASE_URL ??
    'postgresql://postgres:postgres@db:5432/postgres'
const waitTimeoutMs = Number.parseInt(
    process.env.MEMEX_DATABASE_WAIT_TIMEOUT_MS ?? '120000',
    10,
)
const stateRoot = process.env.MEMEX_STATE_ROOT ?? '/var/lib/memex'

const sleep = (milliseconds) =>
    new Promise((resolve) => setTimeout(resolve, milliseconds))

function sha256(value) {
    return createHash('sha256').update(value).digest('hex')
}

async function connectToDatabase(connectionString = databaseUrl) {
    const deadline = Date.now() + waitTimeoutMs
    let lastError
    while (Date.now() < deadline) {
        const client = new PgClient({
            connectionString,
            ...(process.env.MEMEX_DATABASE_SSL === 'true'
                ? { ssl: { rejectUnauthorized: true } }
                : {}),
        })
        try {
            await client.connect()
            return client
        } catch (error) {
            lastError = error
            await client.end().catch(() => undefined)
            await sleep(2_000)
        }
    }
    throw new Error(
        `Database did not become ready within ${waitTimeoutMs}ms: ${
            lastError instanceof Error ? lastError.message : String(lastError)
        }`,
    )
}

async function loadMigrations() {
    const filenames = (await readdir(migrationsDirectory))
        .filter((filename) => filename.endsWith('.sql'))
        .sort()
    return Promise.all(
        filenames.map(async (filename) => {
            const sql = await readFile(
                path.join(migrationsDirectory, filename),
                'utf8',
            )
            return { filename, sql, sha256: sha256(sql) }
        }),
    )
}

async function ensureMigrationTable(client) {
    await client.query('create schema if not exists memex_migrations')
    await client.query(`
        create table if not exists memex_migrations.ledger (
            filename text primary key,
            sha256 text not null,
            applied_at timestamptz not null default now()
        )
    `)
}

// Statements that Postgres refuses to run inside a transaction block. The word
// alone is not enough: function bodies use it in error messages.
const nonTransactionalStatement =
    /\b(?:index|reindex\s+\w+|partition\s+\S+)\s+concurrently\b/i

async function applyMigration(client, migration) {
    const canUseTransaction = !nonTransactionalStatement.test(migration.sql)
    if (canUseTransaction) await client.query('begin')
    try {
        await client.query(migration.sql)
        await client.query(
            `insert into memex_migrations.ledger (filename, sha256)
             values ($1, $2)`,
            [migration.filename, migration.sha256],
        )
        if (canUseTransaction) await client.query('commit')
    } catch (error) {
        if (canUseTransaction)
            await client.query('rollback').catch(() => undefined)
        throw error
    }
}

// The baseline puts a policy on realtime.messages, which Realtime's own
// migrations create when it first starts against the database.
async function waitForRealtimeSchema(client) {
    const deadline = Date.now() + waitTimeoutMs
    let announced = false
    while (true) {
        const {
            rows: [realtime],
        } = await client.query(
            "select to_regclass('realtime.messages') is not null as ready",
        )
        if (realtime.ready) return
        if (Date.now() > deadline) {
            throw new Error(
                `realtime.messages did not appear within ${waitTimeoutMs}ms. ` +
                    'Start Realtime against this database before the migrations.',
            )
        }
        if (!announced) {
            process.stdout.write('Waiting for Realtime to create its schema\n')
            announced = true
        }
        await sleep(2_000)
    }
}

async function runMigrations() {
    const client = await connectToDatabase()
    try {
        await client.query(
            "select pg_advisory_lock(hashtext('memex-self-hosted-migrations'))",
        )
        await ensureMigrationTable(client)
        const appliedResult = await client.query(
            'select filename, sha256 from memex_migrations.ledger',
        )
        const applied = new Map(
            appliedResult.rows.map((row) => [row.filename, row.sha256]),
        )
        if (applied.size === 0) {
            const {
                rows: [existing],
            } = await client.query(
                "select to_regclass('public.content_entities') is not null as has_schema",
            )
            if (existing.has_schema) {
                throw new Error(
                    'This database has the Memex schema but an empty memex_migrations.ledger. ' +
                        'It was migrated before the 2026-11-27 baseline. Build a new ' +
                        'database from the migrations and copy the data into it.',
                )
            }
            await waitForRealtimeSchema(client)
        }
        const migrations = await loadMigrations()
        // Adopt the consolidated schema only for the exact predecessor ledger.
        // Keep the original rows for operators auditing existing installations.
        const baseline = migrations.find(
            (entry) => entry.filename === '20261217120000_baseline.sql',
        )
        if (baseline && applied.size && !applied.has(baseline.filename)) {
            const history = [...applied.keys()]
                .sort()
                .map((name) => `${name}:${applied.get(name)}\n`)
                .join('')
            if (
                sha256(history) !==
                '5b6252d1fddeb3e3d5af4eefe0e70ec3ddef0dd82f40f15353670713e991470a'
            ) {
                throw new Error(
                    'Unknown or incomplete migration history. Finish the previous release migrations before adopting the Memex baseline.',
                )
            }
            await client.query(
                'insert into memex_migrations.ledger (filename, sha256) values ($1, $2)',
                [baseline.filename, baseline.sha256],
            )
            applied.set(baseline.filename, baseline.sha256)
        }
        for (const migration of migrations) {
            const appliedHash = applied.get(migration.filename)
            if (appliedHash && appliedHash !== migration.sha256) {
                throw new Error(
                    `Applied migration ${migration.filename} was modified after installation`,
                )
            }
            if (appliedHash) continue

            process.stdout.write(`Applying ${migration.filename}\n`)
            await applyMigration(client, migration)
        }
        process.stdout.write(
            `Memex database is current (${migrations.length} migrations)\n`,
        )
        return {
            appliedMigrations: migrations.length,
            latestMigration: migrations.at(-1)?.filename ?? null,
        }
    } finally {
        await client
            .query(
                "select pg_advisory_unlock(hashtext('memex-self-hosted-migrations'))",
            )
            .catch(() => undefined)
        await client.end().catch(() => undefined)
    }
}

async function writeMigrationStatus(status) {
    await mkdir(stateRoot, { recursive: true })
    const target = path.join(stateRoot, 'migration-status.json')
    const temporary = `${target}.tmp`
    await writeFile(
        temporary,
        `${JSON.stringify(
            {
                ...status,
                completedAt: new Date().toISOString(),
            },
            null,
            2,
        )}\n`,
        { mode: 0o600 },
    )
    await rename(temporary, target)
}

async function provisionDatabaseLogins() {
    const sql = await readFile(
        process.env.MEMEX_AUTH_PROVISION_SQL ??
            path.join(
                repoRoot,
                'server/services/railway/auth/provision-role.sql',
            ),
        'utf8',
    )
    const client = await connectToDatabase()
    try {
        const {
            rows: [schema],
        } = await client.query(
            `select to_regclass('memex_auth."user"') is not null
                    and to_regclass('memex_auth.account') is not null
                    and to_regclass('memex_auth.session') is not null
                    and exists (select from pg_roles where rolname = 'memex_auth_service') as ready`,
        )
        if (!schema?.ready) {
            throw new Error(
                'The memex_auth schema is not ready; the migrations must succeed before provisioning Memex Auth',
            )
        }
        await client.query('BEGIN')
        if (!runtimeLoginsOnly) {
            const authPassword =
                process.env.MEMEX_AUTH_DATABASE_PASSWORD?.trim() ||
                instanceAuthKey(process.env.JWT_SECRET, 'postgres-login')
            const restPassword =
                process.env.MEMEX_REST_DATABASE_PASSWORD?.trim() ||
                instanceAuthKey(process.env.JWT_SECRET, 'authenticator-login')
            await client.query(
                "select set_config('memex.install_auth_verifier', $1, true), set_config('memex.install_authenticator_verifier', $2, true)",
                [
                    databaseVerifier(authPassword),
                    databaseVerifier(restPassword),
                ],
            )
        }
        const functionLogins = runtimeLoginsOnly
            ? ['memex_always_on_pg', 'memex_serverless_pg']
            : ['memex_core_pg']
        const loginVerifiers = Object.fromEntries(
            [...functionLogins, 'memex_worker_listener', 'memex_realtime'].map(
                (role) => [
                    role,
                    databaseVerifier(
                        instanceAuthKey(
                            process.env.JWT_SECRET,
                            role + '-login',
                        ),
                    ),
                ],
            ),
        )
        await client.query(
            "select set_config('memex.install_runtime_verifiers', $1, true)",
            [JSON.stringify(loginVerifiers)],
        )
        await client.query(sql)
        await client.query('COMMIT')
        process.stdout.write('Runtime database logins are provisioned\n')
    } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined)
        throw error
    } finally {
        await client.end().catch(() => undefined)
    }
}

if (runtimeLoginsOnly) {
    await provisionDatabaseLogins()
} else if (migrationsOnly) {
    await runMigrations()
} else {
    const migrationStatus = await runMigrations()
    await provisionDatabaseLogins()
    await writeMigrationStatus(migrationStatus)
}
