import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import { shellQuote } from './exec.mjs'
import { resolveInstalledBinaries } from './services.mjs'

// Pinned PGDG pgBackRest version shared across VPS (PGDG apt) and Railway docs.
export const PGBACKREST_VERSION = '2.60.1'
export const PGBACKREST_STANZA = 'memex'

// Weekly fulls only: the continuous WAL archive covers the days between,
// and daily diffs re-uploaded every touched 1 GB segment file.
const FULL_BACKUP_INTERVAL_SECONDS = 7 * 86_400
const CHECK_INTERVAL_MS = 900_000
const RETRY_INTERVAL_MS = 60_000

export function getPitrMode(config) {
    // Cloud only: localhost never runs pgBackRest backups.
    if (config.mode === 'local') return 'off'
    const mode = (config.env.MEMEX_PITR_MODE?.trim() || 'off').toLowerCase()
    if (!['off', 'archive', 'restore'].includes(mode)) {
        throw new Error(
            `MEMEX_PITR_MODE must be off, archive, or restore (got "${mode}").`,
        )
    }
    return mode
}

export function isBackupEnabled(config) {
    return getPitrMode(config) !== 'off'
}

export function resolvePgBackRestBin(config) {
    return config.env.PGBACKREST_BIN?.trim() || 'pgbackrest'
}

export function resolvePgBackRestConfigPath(config) {
    return (
        config.env.PGBACKREST_CONFIG?.trim() ||
        path.join(config.stateDir, 'pgbackrest.conf')
    )
}

function normalizeS3Endpoint(raw) {
    const endpoint = String(raw || '')
        .trim()
        .replace(/^https:\/\//i, '')
        .replace(/\/+$/, '')
    if (!/^[a-zA-Z0-9.-]+(:[0-9]+)?$/.test(endpoint)) {
        throw new Error(
            'Invalid MEMEX_PITR_S3_ENDPOINT. Use a hostname or HTTPS origin.',
        )
    }
    return endpoint
}

function requirePitrEnv(config) {
    const required = [
        ['PGBACKREST_REPO1_S3_BUCKET', 'PITR requires an archive bucket'],
        ['PGBACKREST_REPO1_S3_REGION', 'PITR requires the bucket region'],
        ['PGBACKREST_REPO1_S3_KEY', 'PITR requires a bucket access key'],
        ['PGBACKREST_REPO1_S3_KEY_SECRET', 'PITR requires a bucket secret key'],
        ['MEMEX_PITR_S3_ENDPOINT', 'PITR requires the HTTPS S3 endpoint'],
    ]
    for (const [key, message] of required) {
        if (!config.env[key]?.trim()) {
            throw new Error(`${message} (${key} is not set).`)
        }
    }
    return {
        endpoint: normalizeS3Endpoint(config.env.MEMEX_PITR_S3_ENDPOINT),
        repoPath: config.env.PGBACKREST_REPO1_PATH?.trim() || '/postgres',
        retentionFull:
            config.env.PGBACKREST_REPO1_RETENTION_FULL?.trim() || '7',
        processMax: config.env.PGBACKREST_PROCESS_MAX?.trim() || '2',
    }
}

export function renderPgBackRestConfig(config) {
    const pitr = requirePitrEnv(config)
    // Secrets (repo1-s3-bucket, region, key, key-secret) stay in environment variables.
    return [
        '[global]',
        'repo1-type=s3',
        `repo1-s3-endpoint=${pitr.endpoint}`,
        `repo1-path=${pitr.repoPath}`,
        'repo1-bundle=y',
        'repo1-retention-full-type=time',
        `repo1-retention-full=${pitr.retentionFull}`,
        'compress-type=zst',
        'log-level-file=off',
        '',
        '[global:backup]',
        `process-max=${pitr.processMax}`,
        '',
        `[${PGBACKREST_STANZA}]`,
        `pg1-path=${config.pgDataDir}`,
        `pg1-port=${config.ports.postgres}`,
        `pg1-socket-path=${config.pgSocketDir}`,
        `pg1-user=${config.pgUser}`,
        '',
    ].join('\n')
}

export async function writePgBackRestConfig(config) {
    const configPath = resolvePgBackRestConfigPath(config)
    const content = renderPgBackRestConfig(config)
    await mkdir(path.dirname(configPath), { recursive: true, mode: 0o750 })
    await writeFile(configPath, content, { mode: 0o640 })
    return configPath
}

export async function preparePostgresBackupArgs(config) {
    const mode = getPitrMode(config)
    if (mode === 'off') return []

    const configPath = await writePgBackRestConfig(config)
    if (mode === 'restore') {
        if (!existsSync(path.join(config.pgDataDir, 'PG_VERSION'))) {
            throw new Error(
                'Restore a base backup into the destination volume before starting PostgreSQL in restore mode.',
            )
        }
        return ['-c', 'archive_mode=off', '-c', 'hot_standby=on']
    }

    if (
        existsSync(path.join(config.pgDataDir, 'recovery.signal')) ||
        existsSync(path.join(config.pgDataDir, 'standby.signal'))
    ) {
        throw new Error(
            'Refusing archive mode on a recovery or standby volume (recovery.signal/standby.signal present). Use MEMEX_PITR_MODE=restore.',
        )
    }

    const pgBackRestBin = resolvePgBackRestBin(config)
    const archiveBin = shellQuote(pgBackRestBin.replaceAll('%', '%%'))
    const archiveConfig = shellQuote(
        `--config=${configPath.replaceAll('%', '%%')}`,
    )
    return [
        '-c',
        'archive_mode=on',
        '-c',
        'archive_timeout=300s',
        '-c',
        `archive_command=${archiveBin} ${archiveConfig} --stanza=${PGBACKREST_STANZA} archive-push "%p"`,
    ]
}

export function decideBackupType(
    infoPayload,
    nowSeconds = Math.floor(Date.now() / 1000),
) {
    const stanza = Array.isArray(infoPayload) ? infoPayload[0] : infoPayload
    const backups = Array.isArray(stanza?.backup)
        ? stanza.backup.filter((entry) => entry && entry.error !== true)
        : []

    let lastFullStop = 0
    for (const backup of backups) {
        const stop = Number(backup?.timestamp?.stop ?? 0)
        if (!Number.isFinite(stop) || stop <= 0) continue
        if (backup.type === 'full' && stop > lastFullStop) {
            lastFullStop = stop
        }
    }

    if (nowSeconds - lastFullStop >= FULL_BACKUP_INTERVAL_SECONDS) {
        return 'full'
    }
    return 'none'
}

function runCommand(command, args, { env = {}, capture = false, signal } = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, {
            env: { ...process.env, ...env },
            stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
            signal,
        })
        let stdout = ''
        let stderr = ''
        if (capture) {
            child.stdout.on('data', (chunk) => {
                stdout += chunk.toString('utf8')
            })
            child.stderr.on('data', (chunk) => {
                stderr += chunk.toString('utf8')
            })
        }
        child.once('error', reject)
        child.once('close', (code) => {
            if (code === 0) {
                resolve({ stdout, stderr })
            } else {
                reject(
                    new Error(
                        `${command} ${args.join(' ')} exited with ${code}${stderr ? `: ${stderr.trim()}` : ''}`,
                    ),
                )
            }
        })
    })
}

async function waitForPostgresReady(
    config,
    { signal, timeoutMs = 120_000 } = {},
) {
    const { resolveBin } = await resolveInstalledBinaries(config)
    const pgIsReadyBin =
        (await resolveBin('postgres', 'pg_isready', { optional: true })) ||
        'pg_isready'
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
        if (signal?.aborted) return false
        try {
            await runCommand(
                pgIsReadyBin,
                [
                    '-q',
                    '-h',
                    '127.0.0.1',
                    '-p',
                    String(config.ports.postgres),
                    '-U',
                    config.pgUser,
                    '-d',
                    config.pgDatabase,
                ],
                { capture: true, signal },
            )
            return true
        } catch {
            await delay(2_000, undefined, { signal }).catch(() => {})
        }
    }
    return false
}

function buildPgBackRestEnv(config) {
    const env = {}
    for (const [key, value] of Object.entries(config.env)) {
        if (key.startsWith('PGBACKREST_') || key.startsWith('MEMEX_PITR_')) {
            env[key] = value
        }
    }
    return env
}

export async function runPgBackRestBackupOnce({
    config,
    forceType = null,
    signal,
    log = (line) => process.stdout.write(`[launcher:backup] ${line}\n`),
} = {}) {
    if (config.mode === 'local') {
        throw new Error(
            'pgBackRest backups are cloud-only (railway and self-hosted modes). Localhost runs no backups.',
        )
    }

    const mode = getPitrMode(config)
    if (mode !== 'archive') {
        log(`MEMEX_PITR_MODE=${mode}; skipping backup run.`)
        return { skipped: true, reason: `mode=${mode}` }
    }

    const configPath = await writePgBackRestConfig(config)
    const pgBackRestBin = resolvePgBackRestBin(config)
    const env = buildPgBackRestEnv(config)
    const ready = await waitForPostgresReady(config, { signal })
    if (!ready) {
        throw new Error(
            `Postgres did not become ready on 127.0.0.1:${config.ports.postgres} for pgBackRest.`,
        )
    }

    await runCommand(
        pgBackRestBin,
        [
            '--config',
            configPath,
            '--stanza',
            PGBACKREST_STANZA,
            'stanza-create',
        ],
        { env, signal },
    )

    let backupType = forceType
    if (!backupType) {
        const { stdout } = await runCommand(
            pgBackRestBin,
            [
                '--config',
                configPath,
                '--stanza',
                PGBACKREST_STANZA,
                '--output=json',
                'info',
            ],
            { env, capture: true, signal },
        )
        const parsed = JSON.parse(stdout)
        backupType = decideBackupType(parsed)
    }

    if (backupType === 'none') {
        log('No pgBackRest backup due yet.')
        return { skipped: false, backupType: 'none' }
    }

    log(
        `Starting pgBackRest ${backupType} backup for stanza "${PGBACKREST_STANZA}"...`,
    )
    await runCommand(
        pgBackRestBin,
        [
            '--config',
            configPath,
            '--stanza',
            PGBACKREST_STANZA,
            `--type=${backupType}`,
            'backup',
        ],
        { env, signal },
    )
    log(`Completed pgBackRest ${backupType} backup.`)
    return { skipped: false, backupType }
}

export async function runPgBackRestBackupLoop({
    config,
    signal,
    log = (line) => process.stdout.write(`[launcher:backup] ${line}\n`),
} = {}) {
    if (config.mode === 'local') {
        log('Local mode detected; pgBackRest backup loop is disabled.')
        return
    }
    const mode = getPitrMode(config)
    if (mode !== 'archive') {
        log(`MEMEX_PITR_MODE=${mode}; pgBackRest backup loop not started.`)
        return
    }

    const configPath = await writePgBackRestConfig(config)
    const pgBackRestBin = resolvePgBackRestBin(config)
    const env = buildPgBackRestEnv(config)

    log('Waiting for Postgres before initializing pgBackRest stanza...')
    // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- signal.aborted changes asynchronously via AbortController while awaiting
    while (!signal?.aborted) {
        if (await waitForPostgresReady(config, { signal, timeoutMs: 30_000 })) {
            break
        }
    }
    if (signal?.aborted) return

    // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- signal.aborted changes asynchronously via AbortController while awaiting
    while (!signal?.aborted) {
        try {
            await runCommand(
                pgBackRestBin,
                [
                    '--config',
                    configPath,
                    '--stanza',
                    PGBACKREST_STANZA,
                    'stanza-create',
                ],
                { env, signal },
            )
            log(`pgBackRest stanza "${PGBACKREST_STANZA}" ready.`)
            break
        } catch (error) {
            if (signal?.aborted) return
            log(
                `PITR stanza initialization failed (${error instanceof Error ? error.message : String(error)}). Retrying in 60s.`,
            )
            await delay(RETRY_INTERVAL_MS, undefined, { signal }).catch(
                () => {},
            )
        }
    }

    // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- signal.aborted changes asynchronously via AbortController while awaiting
    while (!signal?.aborted) {
        try {
            const { stdout } = await runCommand(
                pgBackRestBin,
                [
                    '--config',
                    configPath,
                    '--stanza',
                    PGBACKREST_STANZA,
                    '--output=json',
                    'info',
                ],
                { env, capture: true, signal },
            )
            const backupType = decideBackupType(JSON.parse(stdout))
            if (backupType !== 'none') {
                log(`Running scheduled pgBackRest ${backupType} backup...`)
                await runCommand(
                    pgBackRestBin,
                    [
                        '--config',
                        configPath,
                        '--stanza',
                        PGBACKREST_STANZA,
                        `--type=${backupType}`,
                        'backup',
                    ],
                    { env, signal },
                )
                log(`Scheduled pgBackRest ${backupType} backup succeeded.`)
            }
            await delay(CHECK_INTERVAL_MS, undefined, { signal }).catch(
                () => {},
            )
        } catch (error) {
            if (signal?.aborted) return
            log(
                `PITR backup check/run failed (${error instanceof Error ? error.message : String(error)}). Retrying in 60s.`,
            )
            await delay(RETRY_INTERVAL_MS, undefined, { signal }).catch(
                () => {},
            )
        }
    }
}
