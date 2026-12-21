// Shared pieces of the move to a new database: what is copied, and how both
// sides are reached.
import process from 'node:process'
import { Client } from 'pg'

export const NAME = 'memex_cutover'
export const SCHEMAS = ['public', 'private', 'memex_auth']

export const quote = (value) => `"${String(value).replaceAll('"', '""')}"`
export const literal = (value) => `'${String(value).replaceAll("'", "''")}'`
export const tableName = (table) =>
    `${quote(table.schema)}.${quote(table.name)}`

export async function connect(url, { readOnly = false } = {}) {
    const client = new Client({
        connectionString: url,
        ...(process.env.MEMEX_DATABASE_SSL === 'true'
            ? { ssl: { rejectUnauthorized: true } }
            : {}),
    })
    await client.connect()
    // Both sides name types the same way, whatever the login's search path is.
    await client.query("set search_path = ''")
    // Counting and the held snapshot outlast any session time limit.
    await client.query('set statement_timeout = 0')
    await client.query('set idle_in_transaction_session_timeout = 0')
    // A writing connection can send a password. Only a superuser may set this,
    // which the read-only login is not.
    if (!readOnly) await client.query("set log_statement = 'none'")
    if (readOnly) {
        await client.query('set default_transaction_read_only = on')
        // A login that row security would filter must fail, not read fewer rows.
        await client.query('set row_security = off')
    }
    return client
}

export const rows = async (client, sql, values) =>
    (await client.query(sql, values)).rows

async function readTables(client) {
    const result = await rows(
        client,
        `select n.nspname as schema, c.relname as name,
                c.relreplident as identity,
                exists (select from pg_index i
                        where i.indrelid = c.oid and i.indisprimary) as has_primary_key,
                (select json_agg(json_build_object(
                            'name', a.attname,
                            'type', format_type(a.atttypid, a.atttypmod),
                            'generated', a.attgenerated <> '',
                            'required', a.attnotnull and not a.atthasdef
                        ) order by a.attnum)
                 from pg_attribute a
                 where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
                ) as columns
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where c.relkind = 'r' and n.nspname = any($1)
         order by 1, 2`,
        [SCHEMAS],
    )
    return new Map(result.map((row) => [`${row.schema}.${row.name}`, row]))
}

/**
 * The tables both databases have, with the columns to publish. The new schema
 * decides: a column only the old database has stays behind.
 */
export async function mapping(source, target) {
    const [from, to] = [await readTables(source), await readTables(target)]
    const problems = []
    const tables = []
    const leftBehind = []
    for (const [key, table] of from) {
        if (!to.has(key)) leftBehind.push(key)
    }
    const newOnly = [...to.keys()].filter((key) => !from.has(key))
    for (const [key, wanted] of to) {
        const present = from.get(key)
        if (!present) continue
        const old = new Map(present.columns.map((c) => [c.name, c]))
        const published = []
        const added = []
        for (const column of wanted.columns) {
            const match = old.get(column.name)
            if (!match) {
                added.push(column.name)
                if (column.required)
                    problems.push(
                        `${key}.${column.name} is new, required and has no default`,
                    )
                continue
            }
            if (match.type !== column.type)
                problems.push(
                    `${key}.${column.name} changes type: ${match.type} -> ${column.type}`,
                )
            if (column.generated && !match.generated)
                problems.push(
                    `${key}.${column.name} is generated on the new database only`,
                )
            if (!column.generated && !match.generated)
                published.push(column.name)
        }
        const dropped = present.columns
            .filter((c) => !wanted.columns.some((w) => w.name === c.name))
            .map((c) => c.name)
        // Publishing a table without a replica identity makes the old database
        // reject its updates and deletes.
        const identity =
            present.identity === 'f' ||
            present.identity === 'i' ||
            (present.identity === 'd' && present.has_primary_key)
        if (!identity) problems.push(`${key} has no replica identity`)
        tables.push({
            schema: wanted.schema,
            name: wanted.name,
            published,
            dropped,
            added,
        })
    }
    return { tables, leftBehind, newOnly, problems }
}
