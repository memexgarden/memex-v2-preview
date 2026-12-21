// Brings what changed on the old database since the copy into the new one,
// before or after the switch, as often as needed. It only reads the old
// database and writes the new one in one transaction.
//
// A table with a created and an updated time is matched by time: rows created
// or updated since the copy are inserted, or replace the new database's row
// when that one is older. Without an updated time, new rows are found by
// created time or by primary key, and edits are only counted, not applied.
// Deletions are found by primary key among the rows that existed at the copy:
// rows created before the switch, or, in a table without a created time, the
// keys that prepareDelta recorded before the switch.
import { orphans } from './checks.mjs'
import { literal, quote, rows, tableName } from './common.mjs'
import { primaryKey, psql, stream, write } from './copy.mjs'

const KEYS = 'memex_cutover.snapshot_keys'
const keyOf = (table) => `${table.schema}.${table.name}`
const keyExpression = (columns, alias) =>
    `jsonb_build_array(${columns.map((c) => `${alias}.${quote(c)}`).join(', ')})`

// The created and updated time columns the delta can rely on.
async function timeColumns(target, table) {
    const result = await rows(
        target,
        `select a.attname as name from pg_attribute a
         where a.attrelid = $1::regclass and a.attnum > 0 and not a.attisdropped
           and format_type(a.atttypid, a.atttypmod) like 'timestamp%'`,
        [tableName(table)],
    )
    const names = new Set(result.map((row) => row.name))
    const pick = (candidates) =>
        candidates.find(
            (name) => names.has(name) && table.published.includes(name),
        )
    return {
        created: pick(['created_at', 'createdAt']),
        updated: pick(['updated_at', 'updatedAt']),
    }
}

export async function describeTables(target, tables) {
    const described = []
    for (const table of tables) {
        const key = await primaryKey(target, table)
        if (!key.length) throw new Error(`${keyOf(table)} has no primary key.`)
        described.push({ ...table, key, ...(await timeColumns(target, table)) })
    }
    return described
}

/**
 * Run once on the new database before anything else writes to it: records the
 * keys of the tables without a created time, and moves every sequence far past
 * the old database's value, so rows the delta brings never reuse a number the
 * new database gave out.
 */
export async function prepareDelta(source, target, tables, log) {
    const [exists] = await rows(
        target,
        `select to_regclass('${KEYS}') is not null as found`,
    )
    if (exists.found)
        throw new Error(
            `${KEYS} exists already. It must keep the keys recorded before the switch.`,
        )
    const keyless = tables.filter((table) => !table.created)
    await target.query('begin')
    await target.query('create schema if not exists memex_cutover')
    await target.query(
        `create table ${KEYS} (table_name text not null, key jsonb not null, primary key (table_name, key))`,
    )
    for (const table of keyless) {
        const result = await target.query(
            `insert into ${KEYS} select ${literal(keyOf(table))}, ${keyExpression(table.key, 't')} from ${tableName(table)} t`,
        )
        log(`Recorded ${result.rowCount} keys of ${keyOf(table)}.`)
    }
    const sequences = await rows(
        source,
        `select schemaname as schema, sequencename as name, coalesce(last_value, 0)::text as value
         from pg_sequences where schemaname = any($1)`,
        [[...new Set(tables.map((table) => table.schema))]],
    )
    for (const sequence of sequences) {
        const name = `${quote(sequence.schema)}.${quote(sequence.name)}`
        const [found] = await rows(
            target,
            'select to_regclass($1) is not null as found',
            [name],
        )
        if (!found.found) continue
        await target.query(
            `select setval($1, greatest((select last_value from ${name}), $2::bigint) + 1000000, true)`,
            [name, sequence.value],
        )
        log(`Moved ${name} past ${Number(sequence.value) + 1000000}.`)
    }
    await target.query('commit')
}

function mergeStatement(table, staging, columns) {
    const changed = table.published.filter((c) => !table.key.includes(c))
    const conflict = `on conflict (${table.key.map(quote).join(', ')})`
    const action =
        table.updated && changed.length
            ? `${conflict} do update set ${changed.map((c) => `${quote(c)} = excluded.${quote(c)}`).join(', ')}
               where ${tableName(table)}.${quote(table.updated)} is null
                  or ${tableName(table)}.${quote(table.updated)} < excluded.${quote(table.updated)}`
            : `${conflict} do nothing`
    return `with merged as (insert into ${tableName(table)} (${columns}) overriding system value select ${columns} from ${staging} ${action} returning 1)
            select ${literal(`${keyOf(table)}: inserted or updated `)} || count(*) from merged;\n`
}

export async function delta({
    source,
    target,
    sourceUrl,
    targetUrl,
    tables,
    since,
    switchedAt,
    log,
}) {
    const [keys] = await rows(
        target,
        `select to_regclass('${KEYS}') is not null as found`,
    )
    if (!keys.found && tables.some((table) => !table.created))
        throw new Error(
            `Run prepare-delta on the new database before the switch: ${KEYS} is missing.`,
        )
    await source.query('begin isolation level repeatable read read only')
    const [{ snapshot }] = await rows(
        source,
        'select pg_export_snapshot() as snapshot',
    )
    const writer = psql(
        targetUrl,
        ['-f', '-'],
        '-c session_replication_role=replica -c TimeZone=UTC',
    )
    let output = ''
    writer.child.stdout.on('data', (data) => {
        output += data
    })
    writer.child.stdin.on('error', () => undefined)
    const context = { sourceUrl, snapshot, writer }
    // A source built by migrate.mjs keeps user metadata in memex_auth."user".
    const [legacyUsers] = await rows(
        source,
        "select to_regclass('auth.users') is not null as found",
    )
    const sinceLiteral = `${literal(since)}::timestamptz`
    const switchedLiteral = `${literal(switchedAt)}::timestamptz`
    try {
        await write(
            writer,
            'begin;\nset local statement_timeout = 0;\nset local idle_in_transaction_session_timeout = 0;\n',
        )
        let index = 0
        for (const table of tables) {
            index += 1
            const started = Date.now()
            const columns = table.published.map(quote).join(', ')
            const staging = `memex_delta_${index}`
            const sourceKeys = `memex_delta_keys_${index}`

            // Deletions first, by key, among the rows that existed at the copy, so a
            // row recreated under a new key cannot collide with its old version.
            await write(
                writer,
                `create temporary table ${sourceKeys} (key jsonb primary key) on commit drop;\n`,
            )
            await stream({
                ...context,
                select: `select ${keyExpression(table.key, 't')} from ${tableName(table)} t${table.created ? ` where t.${quote(table.created)} < ${switchedLiteral}` : ''}`,
                into: sourceKeys,
            })
            const existedAtCopy = table.created
                ? `t.${quote(table.created)} < ${switchedLiteral}`
                : `exists (select from ${KEYS} r where r.table_name = ${literal(keyOf(table))} and r.key = ${keyExpression(table.key, 't')})`
            await write(
                writer,
                `with removed as (delete from ${tableName(table)} t where ${existedAtCopy}
                   and not exists (select from ${sourceKeys} s where s.key = ${keyExpression(table.key, 't')}) returning 1)
                 select ${literal(`${keyOf(table)}: deleted `)} || count(*) from removed;\n`,
            )

            const changedSince = [table.created, table.updated]
                .filter(Boolean)
                .map((c) => `${quote(c)} >= ${sinceLiteral}`)
                .join(' or ')
            await write(
                writer,
                // Only the copied columns, without constraints: a column only the
                // new database has stays to its default on insert.
                `create temporary table ${staging} on commit drop as select ${columns} from ${tableName(table)} with no data;\n`,
            )
            await stream({
                ...context,
                select: `select ${columns} from ${tableName(table)}${changedSince ? ` where ${changedSince}` : ''}`,
                into: `${staging} (${columns})`,
            })
            await write(writer, mergeStatement(table, staging, columns))

            // Edits a table without an updated time cannot place in time.
            if (!table.updated && table.published.length > table.key.length) {
                const hashes = `memex_delta_hashes_${index}`
                const rowText = (alias) =>
                    `md5(row(${table.published.map((c) => `${alias}.${quote(c)}`).join(', ')})::text)`
                await write(
                    writer,
                    `create temporary table ${hashes} (key jsonb primary key, hash text) on commit drop;\n`,
                )
                await stream({
                    ...context,
                    select: `select ${keyExpression(table.key, 't')}, ${rowText('t')} from ${tableName(table)} t`,
                    into: hashes,
                })
                await write(
                    writer,
                    `select ${literal(`${keyOf(table)}: rows that differ and were left as they are `)} || count(*)
                     from ${tableName(table)} t join ${hashes} h on h.key = ${keyExpression(table.key, 't')}
                     where h.hash <> ${rowText('t')};\n`,
                )
            }
            log(
                `${index}/${tables.length} ${keyOf(table)} read in ${Math.round((Date.now() - started) / 1000)}s`,
            )
        }

        // Accounts created since the copy keep their metadata in auth.users.
        if (legacyUsers.found) {
            await write(
                writer,
                'create temporary table memex_delta_users (id uuid primary key, app_metadata jsonb, user_metadata jsonb, last_sign_in_at timestamptz) on commit drop;\n',
            )
            await stream({
                ...context,
                select: `select id, coalesce(raw_app_meta_data, '{}'::jsonb), coalesce(raw_user_meta_data, '{}'::jsonb), last_sign_in_at from auth.users where created_at >= ${sinceLiteral}`,
                into: 'memex_delta_users',
            })
            await write(
                writer,
                `with updated as (update memex_auth."user" u set app_metadata = m.app_metadata, user_metadata = m.user_metadata, last_sign_in_at = m.last_sign_in_at
               from memex_delta_users m where u.id = m.id returning 1)
             select 'memex_auth.user metadata: updated ' || count(*) from updated;\n`,
            )
        }
        await write(writer, 'commit;\n')
        writer.child.stdin.end()
        await writer.done
    } catch (error) {
        // Ending the input without a commit rolls the new database back.
        writer.child.stdin.end()
        const cause = await writer.done.then(
            () => undefined,
            (failure) => failure,
        )
        // The new database's own error comes first: it ends both streams.
        throw cause ?? error
    }
    await source.query('commit')
    for (const line of output.split('\n'))
        if (line.trim() && !line.trim().endsWith(' 0')) log(line.trim())
    log(`Delta since ${since} applied to ${tables.length} tables.`)
    const broken = await orphans(target)
    if (broken.length)
        log(`Rows whose key has no target:\n  ${broken.join('\n  ')}`)
    else log('Every foreign key has its target.')
}
