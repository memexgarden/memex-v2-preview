// Read-only checks of both databases.
import { SCHEMAS, quote, rows, tableName } from './common.mjs'

/** Rows whose foreign key points nowhere. Replication does not check keys. */
export async function orphans(client, { parentSchema, from = client } = {}) {
    const keys = await rows(
        client,
        `select con.conname as name,
                cn.nspname as child_schema, c.relname as child,
                pn.nspname as parent_schema, p.relname as parent,
                (select json_agg(a.attname order by k.ord)
                 from unnest(con.conkey) with ordinality k(num, ord)
                 join pg_attribute a on a.attrelid = c.oid and a.attnum = k.num) as child_columns,
                (select json_agg(a.attname order by k.ord)
                 from unnest(con.confkey) with ordinality k(num, ord)
                 join pg_attribute a on a.attrelid = p.oid and a.attnum = k.num) as parent_columns
         from pg_constraint con
         join pg_class c on c.oid = con.conrelid
         join pg_namespace cn on cn.oid = c.relnamespace
         join pg_class p on p.oid = con.confrelid
         join pg_namespace pn on pn.oid = p.relnamespace
         where con.contype = 'f' and cn.nspname = any($1)`,
        [SCHEMAS],
    )
    const found = []
    for (const key of keys) {
        if (parentSchema && key.parent_schema !== parentSchema) continue
        const child = `${quote(key.child_schema)}.${quote(key.child)}`
        const parent = `${quote(key.parent_schema)}.${quote(key.parent)}`
        const notNull = key.child_columns
            .map((column) => `c.${quote(column)} is not null`)
            .join(' and ')
        const joined = key.child_columns
            .map(
                (column, index) =>
                    `p.${quote(key.parent_columns[index])} = c.${quote(column)}`,
            )
            .join(' and ')
        // A table that only the other side has is skipped.
        const [exists] = await rows(
            from,
            'select to_regclass($1) is not null and to_regclass($2) is not null as both',
            [child, parent],
        )
        if (!exists.both) continue
        const [result] = await rows(
            from,
            `select count(*)::bigint as count from ${child} c
             where ${notNull} and not exists (select from ${parent} p where ${joined})`,
        )
        if (Number(result.count) > 0)
            found.push(
                `${key.child_schema}.${key.child} (${key.child_columns.join(', ')}): ${result.count} rows without ${key.parent_schema}.${key.parent}`,
            )
    }
    return found
}

export async function enumGaps(source, target) {
    const read = async (client) =>
        new Map(
            (
                await rows(
                    client,
                    `select n.nspname || '.' || t.typname as name,
                            array_agg(e.enumlabel::text) as labels
                     from pg_enum e join pg_type t on t.oid = e.enumtypid
                     join pg_namespace n on n.oid = t.typnamespace
                     where n.nspname = any($1) group by 1`,
                    [SCHEMAS],
                )
            ).map((row) => [row.name, row.labels]),
        )
    const [from, to] = [await read(source), await read(target)]
    const gaps = []
    for (const [name, labels] of from) {
        const wanted = to.get(name)
        if (!wanted) continue
        const missing = labels.filter((label) => !wanted.includes(label))
        if (missing.length)
            gaps.push(`${name} lacks the values: ${missing.join(', ')}`)
    }
    return gaps
}

export async function counts(client, tables) {
    const result = new Map()
    for (const table of tables) {
        const [row] = await rows(
            client,
            `select count(*)::bigint as count from ${tableName(table)}`,
        )
        result.set(`${table.schema}.${table.name}`, row.count)
    }
    return result
}

export async function serverFacts(source, target) {
    const [from] = await rows(
        source,
        `select current_setting('wal_level') as wal_level,
                current_setting('max_replication_slots')::int
                    - (select count(*) from pg_replication_slots)::int as free_slots,
                current_setting('max_slot_wal_keep_size') as wal_keep,
                pg_size_pretty(pg_database_size(current_database())) as size,
                to_regclass('memex_migrations.ledger') is not null as is_new,
                (select system_identifier::text from pg_control_system()) || '/' || current_database() as system_id`,
    )
    const [to] = await rows(
        target,
        `select to_regclass('memex_migrations.ledger') is not null as is_new,
                current_setting('server_version') as version,
                (select system_identifier::text from pg_control_system()) || '/' || current_database() as system_id`,
    )
    return { source: from, target: to }
}
