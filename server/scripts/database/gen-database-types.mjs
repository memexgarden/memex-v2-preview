import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import {
    generateTypescript,
    sortGeneratorMetadata,
} from '@supabase/postgrest-typegen/generation'
import { introspect } from '@supabase/postgrest-typegen/introspection'
import { Pool } from 'pg'
import { format, resolveConfig } from 'prettier'
import { loadLauncherConfig } from '../../launcher/config.mjs'

// Writes common/src/storage/database.types.ts from the local Memex database.
// It reads the schema over a plain Postgres connection, so it needs no Docker:
// the same generator `supabase gen types` runs, called in-process.
//
// The database is the one the local launcher runs. Its URL and password come
// from the launcher config, and the port from the running Postgres, because
// `--port-offset` is not saved anywhere else. `--database-url <url>` or
// MEMEX_DATABASE_URL picks another database.
const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(scriptDir, '../../..')
const outputPath = path.join(repoRoot, 'common/src/storage/database.types.ts')
const schemas = ['public', 'storage']

const argv = process.argv.slice(2)
const explicitUrl = argv.includes('--database-url')
    ? argv[argv.indexOf('--database-url') + 1]
    : process.env.MEMEX_DATABASE_URL?.trim()

async function runningPostgresPort(pidsDir) {
    const pidFile = path.join(pidsDir, 'postgres.json')
    if (!existsSync(pidFile)) return undefined
    const { pid, port } = JSON.parse(await readFile(pidFile, 'utf8'))
    try {
        process.kill(pid, 0)
    } catch {
        return undefined
    }
    return Number.isInteger(port) ? port : undefined
}

async function resolveDatabaseUrl() {
    if (explicitUrl) return explicitUrl
    const config = await loadLauncherConfig({ repoRoot })
    const url = new URL(config.superuserDatabaseUrl)
    const port = process.env.POSTGRES_PORT?.trim()
        ? undefined
        : await runningPostgresPort(config.pidsDir)
    if (port) url.port = String(port)
    return url.toString()
}

const databaseUrl = await resolveDatabaseUrl()
// The introspection runs its queries concurrently, so it gets a pool.
const pool = new Pool({ connectionString: databaseUrl, max: 4 })
try {
    await pool.query('select 1')
} catch (error) {
    await pool.end()
    const { host, port } = new URL(databaseUrl)
    throw new Error(
        `Cannot reach the database at ${host}:${port}. Start the local backend (\`pnpm dev:backend\`) or pass --database-url.`,
        { cause: error },
    )
}

try {
    const metadata = await introspect(pool, { includedSchemas: schemas })
    const prettierConfig = (await resolveConfig(outputPath)) ?? {}
    const types = await generateTypescript(sortGeneratorMetadata(metadata), {
        detectOneToOneRelationships: true,
        format: (code) =>
            format(code, { ...prettierConfig, filepath: outputPath }),
    })
    await writeFile(outputPath, types)
    process.stdout.write(
        `Wrote ${path.relative(repoRoot, outputPath)} from ${new URL(databaseUrl).host}\n`,
    )
} finally {
    await pool.end()
}
