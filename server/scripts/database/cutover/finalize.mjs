// The last step, run while nothing writes to the old database.
import { setTimeout as sleep } from 'node:timers/promises'
import { counts, orphans } from './checks.mjs'
import { NAME, SCHEMAS, quote, rows } from './common.mjs'

async function waitForReplication(source, target) {
    const states = await rows(
        target,
        `select count(*)::int as pending from pg_subscription_rel
         where srsubstate <> 'r'`,
    )
    if (states[0].pending > 0)
        throw new Error(`${states[0].pending} tables are still being copied.`)
    const [{ lsn }] = await rows(
        source,
        'select pg_current_wal_lsn()::text as lsn',
    )
    for (let attempt = 0; attempt < 600; attempt += 1) {
        const [slot] = await rows(
            source,
            `select confirmed_flush_lsn >= $1::pg_lsn as done
             from pg_replication_slots where slot_name = $2`,
            [lsn, NAME],
        )
        if (!slot) throw new Error('The replication slot is gone.')
        if (slot.done) return
        await sleep(500)
    }
    throw new Error('Replication did not catch up within five minutes.')
}

export async function copySequences(source, target) {
    const list = await rows(
        source,
        `select schemaname as schema, sequencename as name, last_value
         from pg_sequences where schemaname = any($1)`,
        [SCHEMAS],
    )
    let copied = 0
    for (const sequence of list) {
        const name = `${quote(sequence.schema)}.${quote(sequence.name)}`
        const [exists] = await rows(
            target,
            'select to_regclass($1) is not null as found',
            [name],
        )
        // A null value means the sequence was never used.
        if (!exists.found || sequence.last_value === null) continue
        await target.query('select setval($1, $2, true)', [
            name,
            sequence.last_value,
        ])
        copied += 1
    }
    return copied
}

// The old database keeps these only in auth.users.
export async function copyUserMetadata(source, target) {
    let after = '00000000-0000-0000-0000-000000000000'
    let updated = 0
    for (;;) {
        const batch = await rows(
            source,
            `select id::text, coalesce(raw_app_meta_data, '{}'::jsonb) as app_metadata,
                    coalesce(raw_user_meta_data, '{}'::jsonb) as user_metadata,
                    last_sign_in_at::text as last_sign_in_at
             from auth.users where id > $1::uuid order by id limit 500`,
            [after],
        )
        if (!batch.length) return updated
        const result = await target.query(
            `update memex_auth."user" u
             set app_metadata = b.app_metadata,
                 user_metadata = b.user_metadata,
                 last_sign_in_at = b.last_sign_in_at
             from jsonb_to_recordset($1::jsonb) as b(
                 id uuid, app_metadata jsonb, user_metadata jsonb,
                 last_sign_in_at timestamptz)
             where u.id = b.id`,
            [JSON.stringify(batch)],
        )
        updated += result.rowCount
        after = batch.at(-1).id
    }
}

export async function finalize(source, target, tables, log) {
    // Scheduled cleanups also write. Their names are printed for a rollback.
    const stopped = await rows(
        source,
        `select jobid, jobname from cron.job where active`,
    )
    for (const job of stopped)
        await source.query('select cron.alter_job($1, active := false)', [
            job.jobid,
        ])
    log(
        `Paused ${stopped.length} scheduled jobs on the old database: ${stopped.map((job) => job.jobname).join(', ')}`,
    )
    try {
        await moveRest(source, target, tables, log)
    } catch (error) {
        // The old database stays in use, so its jobs run again.
        for (const job of stopped)
            await source.query('select cron.alter_job($1, active := true)', [
                job.jobid,
            ])
        log('Resumed the scheduled jobs on the old database.')
        throw error
    }
}

async function moveRest(source, target, tables, log) {
    await waitForReplication(source, target)
    log('Replication has caught up.')

    const [from, to] = [
        await counts(source, tables),
        await counts(target, tables),
    ]
    const different = [...from]
        .filter(([key, count]) => to.get(key) !== count)
        .map(([key, count]) => `${key}: old ${count}, new ${to.get(key)}`)
    if (different.length)
        throw new Error(`Row counts differ:\n  ${different.join('\n  ')}`)
    log(`Row counts match for ${from.size} tables.`)

    log(`Set ${await copySequences(source, target)} sequences.`)
    log(`Copied metadata for ${await copyUserMetadata(source, target)} users.`)

    const broken = await orphans(target)
    if (broken.length)
        throw new Error(
            `Foreign keys without a target:\n  ${broken.join('\n  ')}`,
        )
    log('Every foreign key has its target.')
}

/** Removes the replication objects from both sides. */
export async function release(source, target, log) {
    const [subscription] = await rows(
        target,
        'select 1 as found from pg_subscription where subname = $1',
        [NAME],
    )
    if (subscription) {
        await target.query(`drop subscription ${NAME}`)
        log('Dropped the subscription and its slot.')
    }
    await source.query(`drop publication if exists ${NAME}`)
    const [role] = await rows(
        source,
        'select 1 as found from pg_roles where rolname = $1',
        [NAME],
    )
    if (role) {
        await source.query(`drop owned by ${NAME}`)
        await source.query(`drop role ${NAME}`)
    }
    log('Removed the publication and the replication login.')
}
