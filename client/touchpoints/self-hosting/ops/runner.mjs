/* global process, fetch, AbortSignal, URL, setTimeout, setInterval, clearInterval */
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
    access,
    chmod,
    copyFile,
    cp,
    mkdir,
    open,
    readdir,
    readFile,
    rename,
    rm,
    stat,
    writeFile,
} from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
    applyRailwayPerformance,
    applyRailwayRelease,
} from './railway-adapter.mjs'
import { createBackupLocation, readBackupSettings } from './backup-location.mjs'
import { applyNativeRelease } from './native-release.mjs'
import { isSelfHostedOpsEnabled } from './supervisor.mjs'

const installRoot = path.resolve(
    process.env.MEMEX_INSTALL_DIR ??
        process.env.MEMEX_INSTALL_ROOT ??
        '/opt/memex/current',
)
// The launcher home holds programs and data; its state folder is what the
// server reads and writes.
const homeRoot = path.resolve(
    process.env.MEMEX_HOME ?? process.env.MEMEX_STATE_ROOT ?? '/var/lib/memex',
)
const stateRoot = path.resolve(process.env.MEMEX_STATE_ROOT ?? homeRoot)
const operationsDirectory = path.join(stateRoot, 'operations')
const backupsDirectory = path.join(stateRoot, 'backups')
const envPath = path.resolve(
    process.env.MEMEX_ENV_FILE ?? path.join(installRoot, '.env'),
)
let operationsEnv = process.env
const pollIntervalMs = 10_000
const scheduledBackupIntervalHours = 24
const operationsLockHeartbeatMs = 5_000
const operationsLockStaleMs = 30_000
let running = false

const WRITER_SERVICES = [
    'gateway',
    'core',
    'qdrant',
    'object-storage',
    'realtime',
    'rest',
    'workers',
    'provider-runtime',
]

function log(message) {
    process.stdout.write(`[memex-ops] ${message}\n`)
}

function run(command, args, options = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, {
            cwd: options.cwd ?? installRoot,
            uid: options.uid,
            gid: options.gid,
            env: options.replaceEnv
                ? options.env
                : { ...process.env, ...(options.env ?? {}) },
            stdio: options.quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit',
        })
        let stdout = ''
        let stderr = ''
        if (options.quiet) {
            child.stdout.on('data', (chunk) => (stdout += chunk))
            child.stderr.on('data', (chunk) => (stderr += chunk))
        }
        child.on('error', reject)
        child.on('close', (code) => {
            if (code === 0) resolve({ stdout, stderr })
            else
                reject(
                    new Error(
                        `${command} exited with ${code}${stderr ? `: ${stderr.slice(-1000)}` : ''}`,
                    ),
                )
        })
    })
}

function replaceEnvironmentValue(source, key, value) {
    if (/[\r\n\0]/.test(value)) {
        throw new Error(`${key} contains a control character`)
    }
    const line = `${key}=${value}`
    const expression = new RegExp(`^${key}=.*$`, 'm')
    return expression.test(source)
        ? source.replace(expression, line)
        : `${source.replace(/\n*$/, '\n')}${line}\n`
}

async function atomicJson(filePath, value) {
    await mkdir(path.dirname(filePath), { recursive: true })
    // A fresh exclusive name cannot follow a link planted in the state tree.
    const temporary = `${filePath}.${randomUUID()}.tmp`
    await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, {
        mode: 0o600,
        flag: 'wx',
    })
    await rename(temporary, filePath)
}

async function acquireOperationsLock() {
    const lockPath = path.join(stateRoot, 'operations.lock')
    const owner = `${process.env.RAILWAY_DEPLOYMENT_ID ?? 'local'}:${randomUUID()}`
    let handle = null
    const writeLease = async () => {
        const value = `${JSON.stringify({
            owner,
            updatedAt: new Date().toISOString(),
        })}\n`
        // The timestamp has a fixed length. Keep the lease readable during heartbeats.
        await handle.write(value, 0, 'utf8')
    }

    try {
        handle = await open(lockPath, 'wx', 0o600)
        await writeLease()
    } catch (error) {
        if (handle) {
            await handle.close().catch(() => undefined)
            await rm(lockPath, { force: true })
            throw error
        }
        if (
            !error ||
            typeof error !== 'object' ||
            !('code' in error) ||
            error.code !== 'EEXIST'
        ) {
            throw error
        }
        let modifiedAt
        try {
            modifiedAt = (await stat(lockPath)).mtimeMs
        } catch (statError) {
            if (statError?.code === 'ENOENT') return null
            throw statError
        }
        if (modifiedAt + operationsLockStaleMs >= Date.now()) {
            return null
        }
        await rm(lockPath, { force: true })
        return acquireOperationsLock()
    }

    const heartbeat = setInterval(
        () =>
            void writeLease().catch((error) =>
                log(
                    `Operations lease heartbeat failed: ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                ),
            ),
        operationsLockHeartbeatMs,
    )
    return async () => {
        clearInterval(heartbeat)
        await handle.close().catch(() => undefined)
        try {
            const existing = JSON.parse(await readFile(lockPath, 'utf8'))
            if (existing.owner === owner) await rm(lockPath, { force: true })
        } catch {
            /* ignore */
        }
    }
}

function timestamp() {
    return new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_')
}

function sleep(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

function positiveInteger(value, fallback, minimum = 1, maximum = Infinity) {
    const parsed = Number(value)
    return Number.isInteger(parsed) && parsed >= minimum
        ? Math.min(parsed, maximum)
        : fallback
}

function postgresEnvironment() {
    const databaseUrl = operationsEnv.MEMEX_DATABASE_URL?.trim()
    const urlPassword = databaseUrl ? new URL(databaseUrl).password : ''
    return {
        PGPASSWORD: urlPassword
            ? decodeURIComponent(urlPassword)
            : (operationsEnv.POSTGRES_PASSWORD ?? ''),
    }
}

function postgresConnectionArguments(database, username) {
    const databaseUrl = operationsEnv.MEMEX_DATABASE_URL?.trim()
    if (databaseUrl) {
        const url = new URL(databaseUrl)
        url.username = username
        url.password = ''
        url.pathname = `/${database}`
        return ['--dbname', url.toString()]
    }
    return [
        '--host',
        operationsEnv.POSTGRES_HOST || '127.0.0.1',
        '--port',
        operationsEnv.POSTGRES_PORT || '54322',
        '--username',
        username,
        '--dbname',
        database,
    ]
}

async function pathExists(filePath) {
    try {
        await access(filePath)
        return true
    } catch {
        return false
    }
}

async function hasSystemdTarget() {
    if (process.platform !== 'linux') return false
    try {
        await run('systemctl', ['cat', 'memex.target'], { quiet: true })
        return true
    } catch {
        return false
    }
}

function launcherCliPath(root = installRoot) {
    return path.join(root, 'server', 'launcher', 'cli.mjs')
}

function launcherModuleUrl(filename) {
    return pathToFileURL(path.join(installRoot, 'server', 'launcher', filename))
        .href
}

async function resolvePostgresTool(name) {
    if (
        operationsEnv.MEMEX_MANAGED_DEPLOYMENT === 'true' ||
        operationsEnv.MEMEX_LAUNCHER_MODE === 'railway'
    ) {
        return name
    }
    const { resolveInstalledBinaries } = await import(
        launcherModuleUrl('services.mjs')
    )
    const { resolveBin } = await resolveInstalledBinaries({
        cacheDir:
            process.env.MEMEX_LAUNCHER_CACHE_DIR ??
            path.join(homeRoot, 'programs'),
    })
    return resolveBin('postgres', name)
}

function backupPassphrase() {
    const passphrase = operationsEnv.MEMEX_BACKUP_PASSPHRASE
    if (passphrase?.trim()) {
        return {
            argument: 'env:MEMEX_BACKUP_PASSPHRASE',
            env: { MEMEX_BACKUP_PASSPHRASE: passphrase },
        }
    }
    const filename =
        operationsEnv.MEMEX_BACKUP_PASSPHRASE_FILE ||
        path.join(stateRoot, 'backup-recovery-key')
    return { argument: `file:${filename}` }
}

function storageBackupRoot() {
    return path.resolve(
        operationsEnv.MEMEX_STORAGE_BACKUP_ROOT ??
            path.join(homeRoot, 'data', 'object-storage'),
    )
}

async function runLauncher(args, options = {}) {
    const root = options.installDir ?? installRoot
    const mode = options.mode ?? 'self-hosted'
    const home = options.stateRoot ?? homeRoot
    const targetEnvPath = options.envPath ?? envPath
    const cli = launcherCliPath(root)
    return run(
        process.execPath,
        [
            cli,
            ...args,
            '--mode',
            mode,
            '--home',
            home,
            '--repo-root',
            root,
            '--env-file',
            targetEnvPath,
            ...(options.portOffset !== undefined
                ? ['--port-offset', String(options.portOffset)]
                : []),
        ],
        { cwd: root, ...options },
    )
}

async function stopWriterServices() {
    if (await hasSystemdTarget()) {
        // The target also owns the sockets that can start writer services.
        await run('systemctl', ['stop', 'memex.target'], { quiet: true })
        await run('systemctl', ['start', 'memex-postgres.service'], {
            quiet: true,
        })
        await runLauncher(['wait-ready', 'postgres'], { quiet: true })
        return
    }
    const { stdout } = await runLauncher(['status', '--json'], { quiet: true })
    const writers = JSON.parse(stdout)
        .map((row) => row.name)
        .filter((name) => WRITER_SERVICES.includes(name))
    if (writers.length === 0) {
        throw new Error('No Memex writer services were found')
    }
    await runLauncher(['stop', ...writers], { quiet: true })
}

async function startAllServices() {
    if (await hasSystemdTarget()) {
        await run('systemctl', ['start', 'memex.target'])
        return
    }
    if (await pathExists(launcherCliPath())) {
        await runLauncher(['start', 'all'])
    }
}

async function waitForPublicReadiness(timeoutMs = 120_000, explicitUrl = null) {
    const healthUrl = explicitUrl
        ? new URL(explicitUrl)
        : operationsEnv.MEMEX_INTERNAL_READINESS_URL
          ? new URL(operationsEnv.MEMEX_INTERNAL_READINESS_URL)
          : new URL('/readyz', operationsEnv.MEMEX_PUBLIC_ORIGIN)
    const deadline = Date.now() + timeoutMs
    let readinessError = 'readiness did not respond'
    while (Date.now() < deadline) {
        try {
            const response = await fetch(healthUrl, {
                signal: AbortSignal.timeout(10_000),
            })
            if (response.ok) return
            readinessError = `readiness returned ${response.status}`
        } catch (error) {
            readinessError =
                error instanceof Error ? error.message : String(error)
        }
        await sleep(3_000)
    }
    throw new Error(`Instance ${readinessError}`)
}

async function readBackupMetadata(backupId) {
    try {
        return JSON.parse(
            await readFile(
                path.join(backupsDirectory, backupId, 'metadata.json'),
                'utf8',
            ),
        )
    } catch (error) {
        if (error?.code === 'ENOENT') return null
        throw error
    }
}

async function createBackup(reason = 'scheduled') {
    const backupId = timestamp()
    const destination = path.join(backupsDirectory, backupId)
    const staging = path.join(destination, 'staging')
    await mkdir(staging, { recursive: true })
    const startedAt = new Date().toISOString()
    log(`Creating ${reason} backup ${backupId}`)
    const location = createBackupLocation(
        await readBackupSettings(stateRoot),
        installRoot,
    )
    let metadata

    try {
        await run(
            await resolvePostgresTool('pg_dump'),
            [
                ...postgresConnectionArguments(
                    operationsEnv.POSTGRES_DB || 'postgres',
                    'postgres',
                ),
                '--format=custom',
                '--file',
                path.join(staging, 'database.dump'),
            ],
            { env: postgresEnvironment() },
        )

        const configurationIncluded = await pathExists(envPath)
        if (configurationIncluded) {
            await copyFile(envPath, path.join(staging, 'instance.env'))
        }
        for (const filename of [
            'migration-status.json',
            'update-preferences.json',
            'backup-recovery-key',
        ]) {
            const source = path.join(stateRoot, filename)
            if (await pathExists(source)) {
                await copyFile(source, path.join(staging, filename))
            }
        }
        const storageRoot = storageBackupRoot()
        const localStorageIncluded =
            operationsEnv.MEMEX_STORAGE_MODE !== 's3' &&
            (await pathExists(storageRoot))
        if (localStorageIncluded) {
            await cp(storageRoot, path.join(staging, 'storage'), {
                recursive: true,
            })
        }

        const archivePath = path.join(destination, 'backup.tar.gz')
        await run('tar', ['-czf', archivePath, '-C', staging, '.'])
        const passphrase = backupPassphrase()
        const encryptedPath = `${archivePath}.enc`
        await run(
            'openssl',
            [
                'enc',
                '-aes-256-cbc',
                '-salt',
                '-pbkdf2',
                '-iter',
                '250000',
                '-in',
                archivePath,
                '-out',
                encryptedPath,
                '-pass',
                passphrase.argument,
            ],
            { env: passphrase.env },
        )
        await rm(staging, { recursive: true, force: true })
        await rm(archivePath, { force: true })
        if (location) {
            await location.upload(backupId, encryptedPath)
            await rm(encryptedPath, { force: true })
        }
        metadata = {
            backupId,
            reason,
            // Null: the archive stays in the state folder.
            location: location?.id ?? null,
            startedAt,
            completedAt: new Date().toISOString(),
            encrypted: true,
            compression: 'gzip',
            configurationIncluded,
            localStorageIncluded,
            externalStorageBackupRequired:
                operationsEnv.MEMEX_STORAGE_MODE === 's3',
            serverVersion: operationsEnv.MEMEX_SERVER_VERSION ?? null,
            instanceId: operationsEnv.MEMEX_INSTANCE_ID ?? null,
        }
        await atomicJson(path.join(destination, 'metadata.json'), metadata)
        await atomicJson(path.join(stateRoot, 'last-backup.json'), metadata)
    } catch (error) {
        await rm(destination, { recursive: true, force: true })
        throw error
    }
    log(`Backup ${backupId} completed`)
    await enforceRetention(location)
    return metadata
}

async function createBackupBeforeMigration() {
    try {
        const updateStatus = JSON.parse(
            await readFile(path.join(stateRoot, 'last-update.json'), 'utf8'),
        )
        if (
            updateStatus.state === 'running' &&
            updateStatus.backupId &&
            updateStatus.backupCompletedAt
        ) {
            log(
                `Reusing pre-update backup ${updateStatus.backupId} for migration rollback`,
            )
            return JSON.parse(
                await readFile(
                    path.join(
                        backupsDirectory,
                        updateStatus.backupId,
                        'metadata.json',
                    ),
                    'utf8',
                ),
            )
        }
    } catch {
        /* ignore */
    }

    let lastError = null
    for (let attempt = 1; attempt <= 60; attempt += 1) {
        try {
            return await createBackup('before-migration')
        } catch (error) {
            lastError = error
            if (attempt === 60) break
            log(
                `Pre-migration backup is waiting for the database (attempt ${attempt}/60)`,
            )
            await sleep(5_000)
        }
    }
    throw new Error(
        `Pre-migration backup could not complete: ${
            lastError instanceof Error ? lastError.message : String(lastError)
        }`,
    )
}

// Counts the backups at the current location; those at an earlier one stay.
async function enforceRetention(location) {
    const retention = positiveInteger(
        operationsEnv.MEMEX_BACKUP_RETENTION_COUNT,
        7,
        2,
        7,
    )
    const entries = []
    for (const entry of await readdir(backupsDirectory, {
        withFileTypes: true,
    })) {
        if (!entry.isDirectory()) continue
        const metadata = await readBackupMetadata(entry.name)
        // No metadata: the process ended before that backup was complete.
        if (!metadata) {
            await rm(path.join(backupsDirectory, entry.name), {
                recursive: true,
                force: true,
            })
        } else if ((metadata.location ?? null) === (location?.id ?? null)) {
            entries.push(entry.name)
        }
    }
    entries.sort().toReversed()
    for (const expired of entries.slice(retention)) {
        await location?.remove(expired)
        await rm(path.join(backupsDirectory, expired), {
            recursive: true,
            force: true,
        })
    }
}

async function readUpdateStatus(statusPath) {
    try {
        return JSON.parse(await readFile(statusPath, 'utf8'))
    } catch {
        return null
    }
}

async function applyUpdate(request) {
    const release = request.release
    if (!release?.version) {
        throw new Error('Update request is missing release metadata')
    }
    const statusPath = path.join(stateRoot, 'last-update.json')
    const existingStatus = await readUpdateStatus(statusPath)
    const resuming =
        existingStatus?.state === 'running' &&
        existingStatus.toVersion === release.version
    const runningStatus = resuming
        ? existingStatus
        : {
              state: 'running',
              startedAt: new Date().toISOString(),
              fromVersion: operationsEnv.MEMEX_SERVER_VERSION ?? null,
              toVersion: release.version,
          }
    await atomicJson(statusPath, runningStatus)

    let previousVersion = resuming ? (runningStatus.fromVersion ?? null) : null
    const recordPreviousVersion = async (version) => {
        if (!previousVersion && version) {
            previousVersion = version
            runningStatus.fromVersion = version
            await atomicJson(statusPath, runningStatus)
        }
    }
    try {
        if (
            release.requiresBackup !== false &&
            !runningStatus.backupCompletedAt
        ) {
            const backup = await createBackup(
                `before-update-${release.version}`,
            )
            runningStatus.backupCompletedAt = backup.completedAt
            runningStatus.backupId = backup.backupId
            await atomicJson(statusPath, runningStatus)
        }

        const updateResult =
            operationsEnv.MEMEX_MANAGED_DEPLOYMENT === 'true'
                ? await applyRailwayRelease({
                      release,
                      log,
                      sleep,
                      recordPreviousVersion,
                  })
                : await applyNativeRelease({
                      release,
                      recordPreviousVersion,
                      installRoot,
                      homeRoot,
                      stateRoot,
                      envPath,
                      log,
                      run,
                      runLauncher,
                      pathExists,
                      hasSystemdTarget,
                      launcherCliPath,
                      replaceEnvironmentValue,
                      timestamp,
                  })
        previousVersion ??= updateResult.previousVersion ?? null
        await waitForPublicReadiness()
        await atomicJson(statusPath, {
            state: 'complete',
            completedAt: new Date().toISOString(),
            fromVersion: previousVersion ?? runningStatus.fromVersion,
            toVersion: release.version,
            version: release.version,
        })
        log(`Update to ${release.version} completed`)
        return { previousVersion }
    } catch (error) {
        await atomicJson(statusPath, {
            state: 'failed',
            failedAt: new Date().toISOString(),
            fromVersion: previousVersion ?? runningStatus.fromVersion,
            toVersion: release.version,
            error: error instanceof Error ? error.message : String(error),
            recovery:
                'Use memex restore or switch the release symlink back only when release notes mark migrations reversible.',
        })
        throw error
    }
}

async function restoreBackup(backupId) {
    if (!/^[A-Za-z0-9_.-]+$/.test(backupId)) {
        throw new Error('Backup ID is invalid')
    }
    const restoreRoot = path.join(stateRoot, 'restore', backupId)
    await rm(restoreRoot, { recursive: true, force: true })
    await mkdir(restoreRoot, { recursive: true })
    let source = path.join(backupsDirectory, backupId, 'backup.tar.gz.enc')
    if (!(await pathExists(source))) {
        const location = createBackupLocation(
            await readBackupSettings(stateRoot),
            installRoot,
        )
        if (!location) throw new Error(`Backup ${backupId} not found`)
        source = path.join(restoreRoot, 'backup.tar.gz.enc')
        log(`Fetching backup ${backupId} from ${location.id}`)
        await location.download(backupId, source)
    }
    const archivePath = path.join(restoreRoot, 'backup.tar.gz')
    const passphrase = backupPassphrase()
    await run(
        'openssl',
        [
            'enc',
            '-d',
            '-aes-256-cbc',
            '-pbkdf2',
            '-iter',
            '250000',
            '-in',
            source,
            '-out',
            archivePath,
            '-pass',
            passphrase.argument,
        ],
        { env: passphrase.env },
    )
    await run('tar', ['-xzf', archivePath, '-C', restoreRoot])
    const managedDeployment = operationsEnv.MEMEX_MANAGED_DEPLOYMENT === 'true'

    const databaseNameValue = postgresIdentifier(
        operationsEnv.POSTGRES_DB || 'postgres',
        'POSTGRES_DB',
    )
    const databaseName = quotePostgresIdentifier(databaseNameValue)
    const databaseOwnerValue = postgresIdentifier(
        operationsEnv.POSTGRES_OWNER || 'postgres',
        'POSTGRES_OWNER',
    )
    const databaseOwner = quotePostgresIdentifier(databaseOwnerValue)
    // The database superuser renames and recreates the database.
    const adminUser = 'postgres'
    const restoreSuffix = randomUUID().replaceAll('-', '')
    const previousDatabaseValue = `memex_previous_${restoreSuffix}`
    const previousDatabase = quotePostgresIdentifier(previousDatabaseValue)
    const psql = await resolvePostgresTool('psql')
    const pgRestore = await resolvePostgresTool('pg_restore')
    const postgresPassword = postgresEnvironment()
    const runAdminSql = (...commands) =>
        run(
            psql,
            [
                ...postgresConnectionArguments('template1', adminUser),
                '--set',
                'ON_ERROR_STOP=1',
                ...commands.flatMap((command) => ['--command', command]),
            ],
            { env: postgresPassword, quiet: true },
        )
    const terminateConnections = (name) =>
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${name}' AND pid <> pg_backend_pid()`
    const restoredStorageRoot = path.join(restoreRoot, 'storage')
    const storageRoot = storageBackupRoot()
    const storageSnapshotRoot = path.join(
        storageRoot,
        `.memex-before-restore-${restoreSuffix}`,
    )
    const hasLocalStorage = await pathExists(restoredStorageRoot)
    let originalDatabaseDisabled = false
    let originalDatabaseRenamed = false
    let storageSnapshotCreated = false
    let storageSnapshotComplete = false
    let restartingServices = false

    if (!managedDeployment) {
        try {
            await stopWriterServices()
        } catch (error) {
            throw new Error(
                'Could not prepare Memex services for restore. Memex services may be stopped. Run memex start to start them again.',
                { cause: error },
            )
        }
    }

    try {
        await runAdminSql(
            `ALTER DATABASE ${databaseName} WITH ALLOW_CONNECTIONS false`,
        )
        originalDatabaseDisabled = true
        await runAdminSql(
            terminateConnections(databaseNameValue),
            `ALTER DATABASE ${databaseName} RENAME TO ${previousDatabase}`,
        )
        originalDatabaseRenamed = true
        // pg_cron can only be restored into the database named by cron.database_name.
        await runAdminSql(
            `CREATE DATABASE ${databaseName} WITH OWNER ${databaseOwner} TEMPLATE template0`,
        )
        await run(
            pgRestore,
            [
                ...postgresConnectionArguments(databaseNameValue, adminUser),
                '--exit-on-error',
                path.join(restoreRoot, 'database.dump'),
            ],
            { env: postgresPassword },
        )

        if (hasLocalStorage) {
            await mkdir(storageRoot, { recursive: true })
            await mkdir(storageSnapshotRoot)
            storageSnapshotCreated = true
            for (const entry of await readdir(storageRoot)) {
                if (path.join(storageRoot, entry) === storageSnapshotRoot) {
                    continue
                }
                await rename(
                    path.join(storageRoot, entry),
                    path.join(storageSnapshotRoot, entry),
                )
            }
            storageSnapshotComplete = true
            for (const entry of await readdir(restoredStorageRoot)) {
                await cp(
                    path.join(restoredStorageRoot, entry),
                    path.join(storageRoot, entry),
                    { recursive: true },
                )
            }
        }

        if (!managedDeployment) {
            restartingServices = true
            await startAllServices()
            await waitForPublicReadiness()
        }
        await atomicJson(path.join(stateRoot, 'last-restore.json'), {
            backupId,
            completedAt: new Date().toISOString(),
            configurationRestored: false,
            localStorageRestored: hasLocalStorage,
        })
    } catch (error) {
        if (restartingServices) {
            try {
                await stopWriterServices()
            } catch (stopError) {
                const storageSnapshot = storageSnapshotCreated
                    ? ` Storage snapshot kept at "${storageSnapshotRoot}".`
                    : ''
                throw new Error(
                    `Restore failed. Rollback did not run because Memex writer services could not be stopped safely (${stopError}). Rollback database "${previousDatabaseValue}" was kept.${storageSnapshot}`,
                    { cause: error },
                )
            }
        }
        if (originalDatabaseDisabled) {
            await runAdminSql(
                ...(originalDatabaseRenamed
                    ? [
                          `DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`,
                          `ALTER DATABASE ${previousDatabase} RENAME TO ${databaseName}`,
                      ]
                    : []),
                `ALTER DATABASE ${databaseName} WITH ALLOW_CONNECTIONS true`,
            ).catch((rollbackError) => {
                log(`Database rollback failed: ${rollbackError}`)
            })
        }
        if (storageSnapshotCreated) {
            if (storageSnapshotComplete) {
                for (const entry of await readdir(storageRoot)) {
                    if (path.join(storageRoot, entry) === storageSnapshotRoot) {
                        continue
                    }
                    await rm(path.join(storageRoot, entry), {
                        recursive: true,
                        force: true,
                    })
                }
            }
            for (const entry of await readdir(storageSnapshotRoot)) {
                await rename(
                    path.join(storageSnapshotRoot, entry),
                    path.join(storageRoot, entry),
                )
            }
            await rm(storageSnapshotRoot, { recursive: true, force: true })
        }
        if (!managedDeployment) {
            await startAllServices().catch((restartError) =>
                log(`Service restart failed: ${restartError}`),
            )
        }
        throw error
    }
    // After the success record is written, a cleanup error must never roll back the restore.
    await runAdminSql(`DROP DATABASE ${previousDatabase} WITH (FORCE)`)
    if (storageSnapshotCreated) {
        await rm(storageSnapshotRoot, { recursive: true, force: true })
    }
    await rm(restoreRoot, { recursive: true, force: true })
    log(`Restore ${backupId} completed`)
}

function postgresIdentifier(value, label) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value)) {
        throw new Error(`${label} must be a PostgreSQL identifier`)
    }
    return value
}

function quotePostgresIdentifier(value) {
    return `"${value}"`
}

export async function applyPerformanceRequest(request, options = {}) {
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
        throw new Error('Performance request must be a JSON object')
    }
    if (
        request.operation !== undefined &&
        request.operation !== 'performance'
    ) {
        throw new Error(
            `Unexpected operation "${String(request.operation)}" in performance request`,
        )
    }
    const targetInstallRoot = path.resolve(options.installDir ?? installRoot)
    const targetStateRoot = path.resolve(options.stateRoot ?? homeRoot)
    const targetEnvPath = path.resolve(options.envPath ?? envPath)
    const targetMode = options.mode ?? 'self-hosted'

    const performanceModulePath = path.join(
        targetInstallRoot,
        'server',
        'launcher',
        'performance.mjs',
    )
    const profilesPath = path.join(
        targetInstallRoot,
        'server',
        'launcher',
        'performance-profiles.json',
    )
    const {
        SERVICE_RESTART_ORDER,
        loadPerformanceProfiles,
        sortServicesForRestart,
        validatePerformanceValues,
    } = await import(pathToFileURL(performanceModulePath).href)

    const profiles = await loadPerformanceProfiles(profilesPath)
    const validated = validatePerformanceValues(request.values, profiles)

    const knownServices = new Set([
        ...SERVICE_RESTART_ORDER,
        'auth',
        'storage-gateway',
        'functions-always-on',
        'functions-serverless',
        'server',
        ...profiles.settings.flatMap((setting) =>
            Array.isArray(setting.restartServices)
                ? setting.restartServices
                : [],
        ),
    ])

    let rawRestartServices = []
    if (Array.isArray(request.restartServices)) {
        for (const serviceName of request.restartServices) {
            if (
                typeof serviceName !== 'string' ||
                !knownServices.has(serviceName)
            ) {
                throw new Error(
                    `Unknown service "${String(serviceName)}" in performance request restartServices`,
                )
            }
        }
        rawRestartServices = request.restartServices
    } else if (Array.isArray(request.changedSettingIds)) {
        const byId = new Map(
            profiles.settings.map((setting) => [setting.id, setting]),
        )
        for (const id of request.changedSettingIds) {
            const setting = byId.get(id)
            if (!setting) {
                throw new Error(
                    `Unknown setting "${String(id)}" in performance request changedSettingIds`,
                )
            }
            for (const serviceName of setting.restartServices ?? []) {
                rawRestartServices.push(serviceName)
            }
        }
    }

    const orderedRestartServices = sortServicesForRestart(rawRestartServices)
    const managedDeployment =
        options.managedDeployment ??
        process.env.MEMEX_MANAGED_DEPLOYMENT === 'true'

    if (managedDeployment) {
        if (orderedRestartServices.length > 0) {
            log(
                `Applying Railway performance settings to: ${orderedRestartServices.join(', ')}`,
            )
            await applyRailwayPerformance({
                profiles,
                envVars: validated.envVars,
                restartServices: orderedRestartServices,
                log,
                sleep,
                client: options.railwayClient,
            })
        }
        if (options.skipReadinessCheck !== true) {
            await waitForPublicReadiness(
                options.readinessTimeoutMs,
                options.readinessUrl,
            )
        }
        log('Railway performance settings applied')
        return {
            mode: 'railway',
            restartedServices: orderedRestartServices,
            updatedEnvKeys: Object.keys(validated.envVars),
        }
    }

    const previousEnvironment = (await pathExists(targetEnvPath))
        ? await readFile(targetEnvPath, 'utf8')
        : ''
    let nextEnvironment = previousEnvironment
    for (const [name, value] of Object.entries(validated.envVars)) {
        nextEnvironment = replaceEnvironmentValue(nextEnvironment, name, value)
    }
    await mkdir(path.dirname(targetEnvPath), { recursive: true })
    await writeFile(targetEnvPath, nextEnvironment, { mode: 0o600 })
    await chmod(targetEnvPath, 0o600)

    const readEnvKeyFromText = (source, key) => {
        const match = source.match(new RegExp(`^${key}=(.*)$`, 'm'))
        return match ? match[1].trim().replace(/^["']|["']$/g, '') : ''
    }
    const parseNonNegativeInt = (raw) =>
        /^\d+$/.test(raw) ? Number.parseInt(raw, 10) : 0
    const effectiveIdleSleepMinutes = parseNonNegativeInt(
        readEnvKeyFromText(nextEnvironment, 'MEMEX_IDLE_SLEEP_MINUTES'),
    )
    const rawEffectiveRealtimeIdleSleep = readEnvKeyFromText(
        nextEnvironment,
        'MEMEX_REALTIME_IDLE_SLEEP_MINUTES',
    )
    const effectiveRealtimeIdleSleepMinutes = rawEffectiveRealtimeIdleSleep
        ? parseNonNegativeInt(rawEffectiveRealtimeIdleSleep)
        : effectiveIdleSleepMinutes

    const SLEEP_SOCKET_SERVICES = new Set([
        'qdrant',
        'realtime',
        'workers',
        'provider-runtime',
    ])
    const PROXIED_SLEEP_SERVICES = new Set(['qdrant', 'realtime'])
    const effectiveIdleSleepForService = (service) => {
        if (!SLEEP_SOCKET_SERVICES.has(service)) return 0
        if (service === 'realtime') return effectiveRealtimeIdleSleepMinutes
        return effectiveIdleSleepMinutes
    }

    const useSystemd = options.useSystemd ?? (await hasSystemdTarget())
    if (orderedRestartServices.length > 0) {
        const childEnv = Object.fromEntries(
            Object.entries(process.env).filter(
                ([key]) =>
                    !key.startsWith('MEMEX_PERF_') &&
                    key !== 'MEMEX_IDLE_SLEEP_MINUTES' &&
                    key !== 'MEMEX_REALTIME_IDLE_SLEEP_MINUTES',
            ),
        )
        Object.assign(childEnv, validated.envVars)

        if (useSystemd) {
            for (const service of orderedRestartServices) {
                if (effectiveIdleSleepForService(service) <= 0) continue
                if (PROXIED_SLEEP_SERVICES.has(service)) {
                    await run('systemctl', [
                        'stop',
                        `memex-${service}-proxy.service`,
                    ]).catch(() => undefined)
                }
                await run('systemctl', [
                    'stop',
                    `memex-${service}.service`,
                ]).catch(() => undefined)
            }
            log('Reinstalling systemd units for updated performance settings')
            await runLauncher(['systemd', 'install'], {
                installDir: targetInstallRoot,
                stateRoot: targetStateRoot,
                envPath: targetEnvPath,
                env: childEnv,
                replaceEnv: true,
            })
            for (const service of orderedRestartServices) {
                if (effectiveIdleSleepForService(service) > 0) {
                    if (PROXIED_SLEEP_SERVICES.has(service)) {
                        await run('systemctl', [
                            'stop',
                            `memex-${service}-proxy.service`,
                        ]).catch(() => undefined)
                    }
                    await run('systemctl', [
                        'stop',
                        `memex-${service}.service`,
                    ]).catch(() => undefined)
                    log(`Restarting systemd socket memex-${service}.socket`)
                    await run('systemctl', [
                        'restart',
                        `memex-${service}.socket`,
                    ])
                } else {
                    log(`Restarting systemd service memex-${service}.service`)
                    await run('systemctl', [
                        'restart',
                        `memex-${service}.service`,
                    ])
                }
            }
        } else {
            const stopOrder = orderedRestartServices.toReversed()
            log(
                `Stopping native launcher services for performance update: ${stopOrder.join(', ')}`,
            )
            await runLauncher(['stop', ...stopOrder], {
                installDir: targetInstallRoot,
                mode: targetMode,
                stateRoot: targetStateRoot,
                envPath: targetEnvPath,
                portOffset: options.portOffset,
                env: childEnv,
                replaceEnv: true,
            })
            log(
                `Starting native launcher services for performance update: ${orderedRestartServices.join(', ')}`,
            )
            await runLauncher(
                ['start', ...orderedRestartServices, '--no-deps'],
                {
                    installDir: targetInstallRoot,
                    mode: targetMode,
                    stateRoot: targetStateRoot,
                    envPath: targetEnvPath,
                    portOffset: options.portOffset,
                    env: childEnv,
                    replaceEnv: true,
                },
            )
        }
    }

    if (options.skipReadinessCheck !== true) {
        await waitForPublicReadiness(
            options.readinessTimeoutMs,
            options.readinessUrl,
        )
    }
    log(
        `Performance settings applied (restarted: ${orderedRestartServices.length > 0 ? orderedRestartServices.join(', ') : 'none'})`,
    )
    return {
        mode: useSystemd ? 'systemd' : 'launcher',
        restartedServices: orderedRestartServices,
        updatedEnvKeys: Object.keys(validated.envVars),
    }
}

// `backupsOnly`: the server runs this as its own user, and updates and
// performance changes need more rights than that.
async function processRequests({ backupsOnly = false } = {}) {
    if (running) return
    running = true
    let releaseOperationsLock = null
    try {
        await mkdir(stateRoot, { recursive: true })
        releaseOperationsLock = await acquireOperationsLock()
        if (!releaseOperationsLock) return
        await mkdir(operationsDirectory, { recursive: true })
        await mkdir(backupsDirectory, { recursive: true })
        const entries = await readdir(operationsDirectory)
        for (const filename of entries.sort()) {
            if (!filename.endsWith('.json')) continue
            if (backupsOnly && !filename.startsWith('backup-request-')) continue
            const source = path.join(operationsDirectory, filename)
            try {
                const request = JSON.parse(await readFile(source, 'utf8'))
                if (filename === 'update-request.json') {
                    await applyUpdate(request)
                } else if (filename.startsWith('backup-request-')) {
                    await createBackup(
                        request.reason === 'scheduled' ? 'scheduled' : 'manual',
                    )
                } else if (filename.startsWith('performance-request-')) {
                    await applyPerformanceRequest(request)
                } else {
                    continue
                }
                await rename(source, `${source}.complete`)
            } catch (error) {
                log(
                    `Operation ${filename} failed: ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                )
                await atomicJson(`${source}.error`, {
                    failedAt: new Date().toISOString(),
                    error:
                        error instanceof Error ? error.message : String(error),
                })
                await rename(source, `${source}.failed`).catch(() => undefined)
            }
        }
        await pruneOperationHistory()
        // The server writes the request for a scheduled backup itself.
        if (backupsOnly) return

        let lastBackup = null
        try {
            lastBackup = JSON.parse(
                await readFile(
                    path.join(stateRoot, 'last-backup.json'),
                    'utf8',
                ),
            )
        } catch {
            /* ignore */
        }
        if (
            !lastBackup?.completedAt ||
            Date.parse(lastBackup.completedAt) +
                scheduledBackupIntervalHours * 3_600_000 <
                Date.now()
        ) {
            await createBackup('scheduled')
        }
    } finally {
        await releaseOperationsLock?.()
        running = false
    }
}

async function pruneOperationHistory() {
    const retention = positiveInteger(
        process.env.MEMEX_OPERATION_HISTORY_RETENTION_COUNT,
        100,
        20,
    )
    const candidates = (
        await Promise.all(
            (await readdir(operationsDirectory, { withFileTypes: true }))
                .filter(
                    (entry) =>
                        entry.isFile() &&
                        /\.(complete|failed|error)$/.test(entry.name),
                )
                .map(async (entry) => {
                    const filePath = path.join(operationsDirectory, entry.name)
                    return {
                        filePath,
                        modifiedAt: (await stat(filePath)).mtimeMs,
                    }
                }),
        )
    ).sort((left, right) => right.modifiedAt - left.modifiedAt)
    await Promise.all(
        candidates
            .slice(retention)
            .map(({ filePath }) => rm(filePath, { force: true })),
    )
}

async function main() {
    const [command, argument] = process.argv.slice(2)
    if (process.env.MEMEX_ENV_FILE) {
        const { parseEnvFile } = await import(launcherModuleUrl('config.mjs'))
        operationsEnv = {
            ...parseEnvFile(await readFile(envPath, 'utf8')),
            ...process.env,
        }
    }
    const opsEnabled = isSelfHostedOpsEnabled(operationsEnv)

    if (command === 'backup') {
        await createBackup('cli')
    } else if (command === 'process-backup-requests') {
        await processRequests({ backupsOnly: true })
    } else if (command === 'test-backup-location') {
        // Settings come over stdin, so the keys never show in a process list.
        let input = ''
        for await (const chunk of process.stdin) input += chunk
        try {
            await createBackupLocation(JSON.parse(input), installRoot).test()
        } catch (error) {
            // The server shows this one line to the admin.
            process.stderr.write(
                `Error: ${error instanceof Error ? error.message : String(error)}\n`,
            )
            process.exitCode = 1
        }
    } else if (command === 'backup-before-migrate') {
        if (!opsEnabled) {
            log(
                'Skipping pre-migration backup (self-hosted operations disabled)',
            )
            return
        }
        await createBackupBeforeMigration()
    } else if (command === 'restore') {
        if (!argument) throw new Error('Usage: runner.mjs restore <backup-id>')
        await restoreBackup(argument)
    } else if (command === 'restore-latest') {
        if (!opsEnabled) {
            log(
                'Skipping automatic restore-latest (self-hosted operations disabled)',
            )
            return
        }
        const backup = JSON.parse(
            await readFile(path.join(stateRoot, 'last-backup.json'), 'utf8'),
        )
        if (typeof backup.backupId !== 'string') {
            throw new Error('Latest backup metadata is invalid')
        }
        await restoreBackup(backup.backupId)
    } else if (command === 'update') {
        if (!argument) {
            throw new Error('Usage: runner.mjs update <release-manifest-json>')
        }
        const release = JSON.parse(await readFile(argument, 'utf8'))
        await applyUpdate({ release })
    } else {
        if (!opsEnabled) {
            log('Self-hosted operations loop disabled; exiting cleanly')
            return
        }
        log('Operations runner started')
        const tick = () =>
            processRequests().catch((error) => {
                log(
                    `Operations cycle failed: ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                )
            })
        await tick()
        setInterval(() => void tick(), pollIntervalMs)
    }
}

// True through a symlinked install root too (/opt/memex/current).
if (import.meta.main) {
    await main()
}
