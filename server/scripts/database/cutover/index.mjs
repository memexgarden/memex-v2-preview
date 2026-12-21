// Moves a database migrated before the baseline into a new one built from the
// migrations, by logical replication. The old database keeps serving until the
// finalize step.
//
//   node server/scripts/database/cutover/index.mjs <step> \
//       --source-url <old> --target-url <new> [--apply]
//
// Steps, in order:
//   check      read-only: what is copied, and what blocks the move
//   copy       one-time copy of the data as of now into an empty new database,
//              in one transaction; only reads the old database
//   prepare-delta  new database, once, before anything else writes to it:
//              records the keys of tables without a created time and moves
//              the sequences past the old database's values
//   delta      what changed on the old database since the copy, into the new
//              one; repeatable before and after the switch. Needs
//              --since <copy time> and --switched-at <time, or now>
//   publish    old database: publication and a replication login
//   subscribe  new database with empty tables: pause its jobs and subscribe
//   status     progress of the copy and the lag
//   finalize   with writes stopped (--writers-stopped): catch up, compare,
//              copy sequences and user metadata, remove replication
//   abort      remove replication from both sides
//
// publish and subscribe need CUTOVER_REPLICATION_PASSWORD, and subscribe needs
// --replication-host <host:port>, the old database as the new one reaches it.
// Without --apply, a step only prints what it would do. Both URLs need a
// superuser.
import process from 'node:process'
import { counts, enumGaps, orphans, serverFacts } from './checks.mjs'
import {
    NAME,
    SCHEMAS,
    connect,
    literal,
    mapping,
    quote,
    rows,
    tableName,
} from './common.mjs'
import { assertEmptyDestination, copy } from './copy.mjs'
import { delta, describeTables, prepareDelta } from './delta.mjs'
import { finalize, release } from './finalize.mjs'

const [step, ...argv] = process.argv.slice(2)
const option = (name) =>
    argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined
const apply = argv.includes('--apply')
const log = (message) => console.log(message)
const steps = [
    'check',
    'copy',
    'prepare-delta',
    'delta',
    'publish',
    'subscribe',
    'status',
    'finalize',
    'abort',
]

const sourceUrl = option('--source-url') ?? process.env.CUTOVER_SOURCE_URL
const targetUrl = option('--target-url') ?? process.env.CUTOVER_TARGET_URL
if (!steps.includes(step) || !sourceUrl || !targetUrl) {
    console.error(
        `Usage: cutover <${steps.join('|')}> --source-url <old> --target-url <new> [--apply]`,
    )
    process.exit(2)
}

function password() {
    const value = process.env.CUTOVER_REPLICATION_PASSWORD
    if (!value) throw new Error('Set CUTOVER_REPLICATION_PASSWORD.')
    return value
}

// Only publish, abort and finalize change anything on the old database.
const source = await connect(sourceUrl, {
    readOnly: [
        'check',
        'copy',
        'prepare-delta',
        'delta',
        'subscribe',
        'status',
    ].includes(step),
})
const target = await connect(targetUrl)
try {
    const facts = await serverFacts(source, target)
    // Swapped URLs would empty the wrong database.
    if (facts.source.system_id === facts.target.system_id)
        throw new Error('The source and the target are the same database.')
    // A source built by migrate.mjs too (moving to a new volume) has to be
    // named on purpose.
    if (
        facts.source.is_new &&
        process.env.CUTOVER_SOURCE_IS_MIGRATED !== 'true'
    )
        throw new Error(
            'The source already has the new migration ledger. Set CUTOVER_SOURCE_IS_MIGRATED=true to copy from it on purpose.',
        )
    if (!facts.target.is_new)
        throw new Error('The target was not built by migrate.mjs.')
    const plan = await mapping(source, target)

    if (step === 'check') {
        const gaps = await enumGaps(source, target)
        const missingUsers = await orphans(target, {
            parentSchema: 'memex_auth',
            from: source,
        })
        log(
            `Old database: ${facts.source.size}, wal_level ${facts.source.wal_level}, ${facts.source.free_slots} free replication slots, WAL kept per slot ${facts.source.wal_keep}`,
        )
        log(`New database: PostgreSQL ${facts.target.version}`)
        log(`Tables to copy: ${plan.tables.length}`)
        for (const table of plan.tables.filter(
            (t) => t.dropped.length || t.added.length,
        ))
            log(
                `  ${table.schema}.${table.name}: left behind [${table.dropped}], new [${table.added}]`,
            )
        log(`Only in the old database: ${plan.leftBehind.join(', ') || 'none'}`)
        log(`Only in the new database: ${plan.newOnly.join(', ') || 'none'}`)
        const blockers = [
            ...plan.problems,
            ...gaps,
            ...missingUsers,
            ...(facts.source.wal_level === 'logical'
                ? []
                : ['The old database needs wal_level=logical.']),
            ...(facts.source.free_slots >= 2
                ? []
                : ['The old database needs two free replication slots.']),
        ]
        log(
            blockers.length
                ? `Blockers:\n  ${blockers.join('\n  ')}`
                : 'No blockers.',
        )
        process.exitCode = blockers.length ? 1 : 0
    } else if (plan.problems.length && step !== 'abort' && step !== 'status') {
        throw new Error(`Run check first:\n  ${plan.problems.join('\n  ')}`)
    } else if (step === 'copy') {
        await assertEmptyDestination(target, plan.tables)
        log(
            `Copies ${plan.tables.length} tables into the new database in one transaction.`,
        )
        if (apply)
            await copy({
                source,
                target,
                sourceUrl,
                targetUrl,
                tables: plan.tables,
                log,
            })
    } else if (step === 'prepare-delta' || step === 'delta') {
        const tables = await describeTables(target, plan.tables)
        const count = (test) => tables.filter(test).length
        log(
            `${tables.length} tables: ${count((t) => t.created && t.updated)} by created and updated time, ${count((t) => t.created && !t.updated)} by created time only, ${count((t) => !t.created && t.updated)} by updated time only, ${count((t) => !t.created && !t.updated)} by primary key only.`,
        )
        if (step === 'prepare-delta') {
            if (apply) await prepareDelta(source, target, tables, log)
        } else {
            const time = (name) => {
                const value = option(name)
                if (!value) throw new Error(`Pass ${name} <ISO time>.`)
                const date = value === 'now' ? new Date() : new Date(value)
                if (Number.isNaN(date.getTime()))
                    throw new Error(`${name} is not a time: ${value}`)
                return date.toISOString()
            }
            const since = time('--since')
            const switchedAt = time('--switched-at')
            log(
                `Changes since ${since}; rows created before ${switchedAt} existed at the copy.`,
            )
            if (apply)
                await delta({
                    source,
                    target,
                    sourceUrl,
                    targetUrl,
                    tables,
                    since,
                    switchedAt,
                    log,
                })
        }
    } else if (step === 'publish') {
        const entries = plan.tables.map((table) =>
            table.dropped.length
                ? `${tableName(table)} (${table.published.map(quote).join(', ')})`
                : tableName(table),
        )
        log(`Publishes ${entries.length} tables as ${NAME}.`)
        if (apply) {
            const secret = password()
            await source.query('begin')
            // Row security would hide rows from the initial copy.
            await source.query(
                `create role ${NAME} login replication bypassrls password ${literal(secret)}`,
            )
            await source.query(
                `grant usage on schema ${SCHEMAS.map(quote).join(', ')} to ${NAME}`,
            )
            await source.query(
                `grant select on ${plan.tables.map(tableName).join(', ')} to ${NAME}`,
            )
            await source.query(
                `create publication ${NAME} for table ${entries.join(', ')}`,
            )
            await source.query('commit')
            log('Published.')
        }
    } else if (step === 'subscribe') {
        // The initial copy needs empty tables, and nothing is emptied here.
        for (const table of plan.tables) {
            const [row] = await rows(
                target,
                `select exists (select from ${tableName(table)}) as filled`,
            )
            if (row.filled)
                throw new Error(
                    `${table.schema}.${table.name} on the new database has rows. Replication needs empty tables.`,
                )
        }
        const host = option('--replication-host')
        if (!host) throw new Error('Pass --replication-host <host:port>.')
        const [name, port = '5432'] = host.split(':')
        const database = new URL(sourceUrl).pathname.slice(1) || 'postgres'
        log(
            `Pauses the new database's jobs and subscribes ${plan.tables.length} tables to ${host}.`,
        )
        if (apply) {
            const secret = password()
            await target.query(
                'update cron.job set active = false where active',
            )
            // One copy worker, so the old database needs only two slots.
            await target.query(
                'alter system set max_sync_workers_per_subscription = 1',
            )
            await target.query('select pg_reload_conf()')
            const connection = `host=${name} port=${port} dbname=${database} user=${NAME} password=${secret.replaceAll('\\', '\\\\').replaceAll(' ', '\\ ')}`
            await target.query(
                `create subscription ${NAME} connection ${literal(connection)} publication ${NAME}`,
            )
            log('Subscribed. Follow it with the status step.')
        }
    } else if (step === 'status') {
        const states = await rows(
            target,
            `select srsubstate as state, count(*)::int as tables
             from pg_subscription_rel group by 1 order by 1`,
        )
        log(
            `Tables by state (r is ready): ${states.map((s) => `${s.state}=${s.tables}`).join(' ') || 'not subscribed'}`,
        )
        const slots = await rows(
            source,
            `select slot_name, active, wal_status,
                    pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), confirmed_flush_lsn)) as lag
             from pg_replication_slots where slot_name like $1`,
            [`%${NAME}%`],
        )
        for (const slot of slots)
            log(
                `Slot ${slot.slot_name}: active ${slot.active}, WAL ${slot.wal_status}, lag ${slot.lag}`,
            )
        const errors = await rows(
            target,
            `select apply_error_count, sync_error_count
             from pg_stat_subscription_stats where subname = $1`,
            [NAME],
        )
        for (const error of errors)
            log(
                `Errors: apply ${error.apply_error_count}, copy ${error.sync_error_count}`,
            )
    } else if (step === 'finalize') {
        if (!argv.includes('--writers-stopped') || !apply) {
            const [from, to] = [
                await counts(source, plan.tables),
                await counts(target, plan.tables),
            ]
            const behind = [...from].filter(([key, n]) => to.get(key) !== n)
            log(
                `Dry run: ${behind.length} tables differ in row count. Stop every writer, then pass --writers-stopped --apply.`,
            )
        } else {
            await finalize(source, target, plan.tables, log)
            await release(source, target, log)
            await target.query(
                'update cron.job set active = true where not active',
            )
            log(
                'The new database is ready and its jobs run. Point the services at it.',
            )
        }
    } else if (step === 'abort') {
        log('Removes the subscription, publication and replication login.')
        if (apply) await release(source, target, log)
    }
} catch (error) {
    await source.query('rollback').catch(() => undefined)
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
} finally {
    await source.end().catch(() => undefined)
    await target.end().catch(() => undefined)
}
