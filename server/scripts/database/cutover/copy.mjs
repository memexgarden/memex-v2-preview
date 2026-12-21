// A one-time copy of the data as of one moment, into an empty new database. It
// only reads the old database. Writes made there afterwards are not carried
// over.
//
// The copy refuses a destination with data. It pauses active scheduled jobs
// before the data copy transaction. Those jobs stay paused if the copy fails.
import { spawn } from 'node:child_process'
import { pipeline } from 'node:stream/promises'
import process from 'node:process'
import { counts, orphans } from './checks.mjs'
import { SCHEMAS, literal, quote, rows, tableName } from './common.mjs'

// Tables in which the migrations create rows. Their rows from the old database
// are inserted or replace the row with the same primary key.
const SEEDED = new Set([
    'private.read_only_auth_users',
    'public.embedding_write_budget',
    'public.embedding_write_slots',
    'public.qdrant_named_entity_alias_sync_state',
    'public.qdrant_search_sync_settings',
    'public.search_performance_global_snapshots',
    'public.user_data_migration_worker_credentials',
])

const keyOf = (table) => `${table.schema}.${table.name}`

export async function assertEmptyDestination(target, tables) {
    const filled = []
    for (const table of tables) {
        if (SEEDED.has(keyOf(table))) continue
        const [row] = await rows(
            target,
            `select exists (select from ${tableName(table)}) as filled`,
        )
        if (row.filled) filled.push(keyOf(table))
    }
    if (filled.length)
        throw new Error(
            `The new database already has data, and it is never emptied. Use a new, empty database. Tables with rows:\n  ${filled.join('\n  ')}`,
        )
}

export function psql(url, args, options = '') {
    const child = spawn(
        'psql',
        ['--dbname', url, '-qXAt', '-v', 'ON_ERROR_STOP=1', ...args],
        { env: { ...process.env, PGOPTIONS: options } },
    )
    let errors = ''
    child.stderr.on('data', (data) => {
        errors += data
    })
    const done = new Promise((resolve, reject) => {
        child.on('error', reject)
        child.on('close', (code) =>
            code === 0
                ? resolve()
                : reject(
                      new Error(errors.trim() || `psql exited with ${code}`),
                  ),
        )
    })
    // Awaited later; a rejection before that must not end the process.
    done.catch(() => undefined)
    return { child, done }
}

export function write(writer, text) {
    return new Promise((resolve, reject) => {
        writer.child.stdin.write(text, (error) =>
            error ? reject(error) : resolve(),
        )
    })
}

// Sends the rows of a query on the old database into a table of the writer.
export async function stream({ sourceUrl, snapshot, writer, select, into }) {
    await write(writer, `copy ${into} from stdin;\n`)
    const reader = psql(sourceUrl, [
        '-c',
        'begin isolation level repeatable read read only',
        '-c',
        `set transaction snapshot ${literal(snapshot)}`,
        '-c',
        'set local row_security = off',
        '-c',
        'set local statement_timeout = 0',
        '-c',
        "set local timezone = 'UTC'",
        '-c',
        `copy (${select}) to stdout`,
        '-c',
        'commit',
    ])
    reader.child.stdin.end()
    try {
        await pipeline(reader.child.stdout, writer.child.stdin, { end: false })
    } catch (error) {
        // A broken stream says less than the reading side's own error.
        const failure = await reader.done.then(
            () => undefined,
            (cause) => cause,
        )
        throw failure ?? error
    }
    await reader.done
    await write(writer, '\\.\n')
}

export async function primaryKey(target, table) {
    const result = await rows(
        target,
        `select a.attname as name from pg_index i
         join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
         where i.indrelid = $1::regclass and i.indisprimary`,
        [tableName(table)],
    )
    return result.map((row) => row.name)
}

async function copySeeded(context, table, columns, index) {
    const { writer, target } = context
    const staging = `memex_seed_${index}`
    const key = await primaryKey(target, table)
    const changed = table.published.filter((column) => !key.includes(column))
    await write(
        writer,
        `create temporary table ${staging} (like ${tableName(table)}) on commit drop;\n`,
    )
    await stream({
        ...context,
        select: `select ${columns} from ${tableName(table)}`,
        into: `${staging} (${columns})`,
    })
    const update = changed.length
        ? `do update set ${changed.map((c) => `${quote(c)} = excluded.${quote(c)}`).join(', ')}`
        : 'do nothing'
    await write(
        writer,
        `insert into ${tableName(table)} (${columns}) overriding system value select ${columns} from ${staging} on conflict (${key.map(quote).join(', ')}) ${update};\n`,
    )
}

// The old database keeps these only in auth.users.
async function copyUserMetadata(context) {
    const { writer } = context
    await write(
        writer,
        'create temporary table memex_user_metadata (id uuid primary key, app_metadata jsonb, user_metadata jsonb, last_sign_in_at timestamptz) on commit drop;\n',
    )
    await stream({
        ...context,
        select: `select id, coalesce(raw_app_meta_data, '{}'::jsonb), coalesce(raw_user_meta_data, '{}'::jsonb), last_sign_in_at from auth.users`,
        into: 'memex_user_metadata',
    })
    await write(
        writer,
        'update memex_auth."user" u set app_metadata = m.app_metadata, user_metadata = m.user_metadata, last_sign_in_at = m.last_sign_in_at from memex_user_metadata m where u.id = m.id;\n',
    )
}

async function sequenceStatements(source, target) {
    const list = await rows(
        source,
        `select schemaname as schema, sequencename as name, last_value::text as value
         from pg_sequences where schemaname = any($1) and last_value is not null`,
        [SCHEMAS],
    )
    const statements = []
    for (const sequence of list) {
        const name = `${quote(sequence.schema)}.${quote(sequence.name)}`
        const [exists] = await rows(
            target,
            'select to_regclass($1) is not null as found',
            [name],
        )
        if (exists.found)
            statements.push(
                `select setval(${literal(name)}, ${Number(sequence.value)}, true);\n`,
            )
    }
    return statements
}

// Fails the transaction unless every row arrived.
function countCheck(table, expected) {
    const compare = SEEDED.has(keyOf(table)) ? '<' : '<>'
    const message = literal(
        `${keyOf(table)}: expected ${expected} rows from the old database`,
    )
    return `do $check$ begin if (select count(*) from ${tableName(table)}) ${compare} ${Number(expected)} then raise exception using message = ${message}; end if; end $check$;\n`
}

export async function copy({
    source,
    target,
    sourceUrl,
    targetUrl,
    tables,
    log,
}) {
    await assertEmptyDestination(target, tables)
    await target.query('update cron.job set active = false where active')
    // The snapshot lives as long as this transaction.
    await source.query('begin isolation level repeatable read read only')
    const [{ snapshot }] = await rows(
        source,
        'select pg_export_snapshot() as snapshot',
    )
    const expected = await counts(source, tables)
    const sequences = await sequenceStatements(source, target)

    // The replica role loads rows without firing triggers or key checks.
    const writer = psql(
        targetUrl,
        ['-f', '-'],
        '-c session_replication_role=replica',
    )
    writer.child.stdout.resume()
    // A broken pipe is reported through the process result.
    writer.child.stdin.on('error', () => undefined)
    const context = { source, target, sourceUrl, snapshot, writer }
    try {
        await write(
            writer,
            'begin;\nset local statement_timeout = 0;\nset local idle_in_transaction_session_timeout = 0;\n',
        )
        let done = 0
        for (const table of tables) {
            const started = Date.now()
            const columns = table.published.map(quote).join(', ')
            done += 1
            if (SEEDED.has(keyOf(table)))
                await copySeeded(context, table, columns, done)
            else
                await stream({
                    ...context,
                    select: `select ${columns} from ${tableName(table)}`,
                    into: `${tableName(table)} (${columns})`,
                })
            log(
                `${done}/${tables.length} ${keyOf(table)}: ${expected.get(keyOf(table))} rows sent in ${Math.round((Date.now() - started) / 1000)}s`,
            )
        }
        // A source built by migrate.mjs keeps them in memex_auth."user".
        const [legacyUsers] = await rows(
            source,
            "select to_regclass('auth.users') is not null as found",
        )
        if (legacyUsers.found) await copyUserMetadata(context)
        for (const statement of sequences) await write(writer, statement)
        for (const table of tables)
            await write(writer, countCheck(table, expected.get(keyOf(table))))
        await write(writer, 'commit;\n')
        writer.child.stdin.end()
        await writer.done
    } catch (error) {
        // Ending the input without a commit rolls the destination back.
        writer.child.stdin.end()
        const cause = await writer.done.then(
            () => undefined,
            (failure) => failure,
        )
        // The destination's message says more than the broken pipe it causes.
        throw error.code === 'EPIPE' && cause ? cause : error
    }
    await source.query('commit')
    log(
        `Copied and counted ${tables.length} tables; set ${sequences.length} sequences.`,
    )
    const broken = await orphans(target)
    if (broken.length)
        log(`Rows whose key has no target:\n  ${broken.join('\n  ')}`)
    else log('Every foreign key has its target.')
    log("The new database's scheduled jobs stay paused until the switch.")
}
