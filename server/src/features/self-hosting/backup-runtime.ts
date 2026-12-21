import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { Effect } from 'effect'
import { z } from 'zod'
import type { InstanceBackupSettings } from '@app/common/features/self-hosting/backup-settings'
import { parseEnvFile } from '../../../launcher/storage-environment.mjs'
import { captureBackendSentryException } from '../../runtime/core/process-error-handler'
import { startBackupRun } from './backup-activity'
import type { SelfHostedServerConfig } from './config'
import { RequestBodyError } from './http'
import type { InstanceSetupStorage } from './storage/instance-setup-storage'
import { instanceS3FieldsSchema } from './storage-settings-runtime'

const BACKUP_INTERVAL_MS = 24 * 60 * 60_000
const RETRY_INTERVAL_MS = 60 * 60_000

const backupUpdateSchema = z.discriminatedUnion('mode', [
    z.object({ mode: z.literal('off') }),
    z.object({
        mode: z.literal('folder'),
        folder: z
            .string()
            .trim()
            .min(1)
            .max(2048)
            .refine((value) => path.isAbsolute(value)),
    }),
    z.object({ mode: z.literal('s3') }).extend(instanceS3FieldsSchema.shape),
])

// The runner reads the env file under its own environment, so core's restricted
// database login must not reach it.
const RUNNER_ENVIRONMENT_KEYS = [
    'PATH',
    'HOME',
    'USER',
    'LOGNAME',
    'LANG',
    'LC_ALL',
    'TMPDIR',
    'TZ',
    'MEMEX_LAUNCHER_CACHE_DIR',
    'NODE_EXTRA_CA_CERTS',
]

/** Where backups go, when they run, and the runs themselves. */
export function createBackupRuntime(
    config: SelfHostedServerConfig,
    storage: Pick<
        InstanceSetupStorage,
        | 'readBackupSettings'
        | 'saveBackupSettings'
        | 'queueBackupRequest'
        | 'hasPendingBackupRequest'
        | 'readLastBackupCompletedAt'
        | 'listCompletedBackups'
        | 'readBackupRecoveryKeyFile'
    >,
    env = process.env,
) {
    const envFile = env.MEMEX_ENV_FILE
    const home = env.MEMEX_LAUNCHER_HOME
    const repoRoot = env.MEMEX_REPO_ROOT
    const installation =
        env.MEMEX_RUNTIME_MODE === 'self-hosted' && envFile && home && repoRoot
            ? { envFile, home, repoRoot }
            : null
    let lastAttemptAt = 0

    const requireInstallation = () =>
        installation
            ? Effect.succeed(installation)
            : Effect.fail(
                  new RequestBodyError(
                      'This deployment manages its own backups.',
                      409,
                  ),
              )

    const readSaved = () => storage.readBackupSettings()

    const readInstanceEnvironment = () =>
        Effect.gen(function* () {
            const { envFile } = yield* requireInstallation()
            const contents = yield* Effect.tryPromise({
                try: () => readFile(envFile, 'utf8'),
                catch: (error) => error,
            })
            return parseEnvFile(contents)
        })

    const runRunner = (
        command: string,
        input = '',
    ): Effect.Effect<void, unknown> =>
        Effect.gen(function* () {
            const { envFile, home, repoRoot } = yield* requireInstallation()
            const database = new URL(env.MEMEX_DATABASE_URL ?? '')
            yield* Effect.tryPromise({
                try: () =>
                    new Promise<void>((resolve, reject) => {
                        const child = spawn(
                            process.execPath,
                            [
                                path.join(
                                    repoRoot,
                                    'client/touchpoints/self-hosting/ops/runner.mjs',
                                ),
                                command,
                            ],
                            {
                                cwd: repoRoot,
                                stdio: ['pipe', 'inherit', 'pipe'],
                                env: {
                                    ...Object.fromEntries(
                                        RUNNER_ENVIRONMENT_KEYS.flatMap(
                                            (key) =>
                                                env[key] === undefined
                                                    ? []
                                                    : [[key, env[key]]],
                                        ),
                                    ),
                                    MEMEX_INSTALL_DIR: repoRoot,
                                    MEMEX_HOME: home,
                                    MEMEX_STATE_ROOT: config.stateRoot,
                                    MEMEX_ENV_FILE: envFile,
                                    POSTGRES_HOST: database.hostname,
                                    POSTGRES_PORT: database.port || '5432',
                                },
                            },
                        )
                        let stderr = ''
                        child.stderr.on('data', (chunk: Buffer) => {
                            stderr = `${stderr}${chunk.toString('utf8')}`.slice(
                                -4000,
                            )
                        })
                        child.once('error', reject)
                        child.once('close', (code) => {
                            if (code === 0) resolve()
                            else {
                                const message =
                                    stderr.match(/^Error: (.+)$/m)?.[1]
                                reject(
                                    new Error(
                                        message ??
                                            `The backup runner exited with ${code}`,
                                    ),
                                )
                            }
                        })
                        // The child can exit before it reads its input; `close` reports that.
                        child.stdin.on('error', () => undefined)
                        child.stdin.end(input)
                    }),
                catch: (error) => error,
            })
        })

    const queue = (reason: 'manual' | 'scheduled') =>
        storage.queueBackupRequest({
            reason,
            instanceId: config.discovery.instanceId,
        })

    const hasPendingRequest = () => storage.hasPendingBackupRequest()

    const isDue = (): Effect.Effect<boolean, unknown> =>
        Effect.gen(function* () {
            if (Date.now() - lastAttemptAt < RETRY_INTERVAL_MS) return false
            const completedAt = yield* storage.readLastBackupCompletedAt()
            return (
                !completedAt ||
                Date.parse(completedAt) + BACKUP_INTERVAL_MS < Date.now()
            )
        })

    const check = (): Effect.Effect<void, unknown> =>
        Effect.gen(function* () {
            const saved = yield* readSaved()
            if (!saved || saved.mode === 'off') return
            if (!(yield* hasPendingRequest())) {
                if (!(yield* isDue())) return
                yield* queue('scheduled')
            }
            lastAttemptAt = Date.now()
            yield* runRunner('process-backup-requests')
        })

    /** Runs what is queued or due; one run at a time. */
    const runDue = (): void => {
        if (!installation) return
        startBackupRun(() =>
            Effect.runPromise(
                check().pipe(
                    Effect.catch((error: unknown) =>
                        Effect.sync(() => {
                            void captureBackendSentryException(error, {
                                context: 'self-hosting:backup-run',
                            })
                        }),
                    ),
                ),
            ),
        )
    }

    const read = (): Effect.Effect<InstanceBackupSettings, unknown> =>
        Effect.gen(function* () {
            const saved = installation ? yield* readSaved() : null
            const s3 = saved?.mode === 's3' ? saved : null
            const storageEnv = installation
                ? yield* readInstanceEnvironment()
                : env
            return {
                mode: saved?.mode ?? 'off',
                folder: saved?.mode === 'folder' ? saved.folder : '',
                endpoint: s3?.endpoint ?? '',
                bucket: s3?.bucket ?? '',
                region: s3?.region ?? '',
                editable: installation !== null,
                includesFiles: storageEnv.MEMEX_STORAGE_MODE !== 's3',
            }
        })

    return {
        read,
        runDue,

        /** Writes a test file to the location first, so a wrong one is never saved. */
        save(input: unknown): Effect.Effect<InstanceBackupSettings, unknown> {
            return Effect.gen(function* () {
                const { home } = yield* requireInstallation()
                const result = backupUpdateSchema.safeParse(input)
                if (!result.success) {
                    return yield* Effect.fail(
                        new RequestBodyError(
                            'Enter a full folder path, or a valid S3 endpoint, bucket, region, and credentials.',
                            400,
                        ),
                    )
                }
                const settings = result.data
                if (settings.mode === 'folder') {
                    const relative = path.relative(home, settings.folder)
                    if (
                        relative === '' ||
                        (!relative.startsWith('..') &&
                            !path.isAbsolute(relative))
                    ) {
                        return yield* Effect.fail(
                            new RequestBodyError(
                                `Choose a folder outside ${home}, where Memex keeps its own data.`,
                                400,
                            ),
                        )
                    }
                }
                if (settings.mode !== 'off') {
                    yield* runRunner(
                        'test-backup-location',
                        JSON.stringify(settings),
                    ).pipe(
                        Effect.mapError(
                            (error) =>
                                new RequestBodyError(
                                    error instanceof Error
                                        ? error.message
                                        : String(error),
                                    400,
                                ),
                        ),
                    )
                }
                yield* storage.saveBackupSettings(settings)
                if (settings.mode !== 'off') {
                    // A new location gets its first backup now.
                    if (!(yield* hasPendingRequest())) {
                        yield* queue('scheduled')
                    }
                    runDue()
                }
                return yield* read()
            })
        },

        request(): Effect.Effect<{ requestId: string }, unknown> {
            return Effect.gen(function* () {
                yield* requireInstallation()
                const saved = yield* readSaved()
                if (!saved || saved.mode === 'off') {
                    return yield* Effect.fail(
                        new RequestBodyError('Set up backups first.', 409),
                    )
                }
                const request = yield* queue('manual')
                runDue()
                return request
            })
        },

        list(): Effect.Effect<string[], unknown> {
            return storage.listCompletedBackups()
        },

        /** The key that decrypts the archives; without a copy elsewhere, losing the server loses them. */
        recoveryKey(): Effect.Effect<{ recoveryKey: string }, unknown> {
            return Effect.gen(function* () {
                const instance = yield* readInstanceEnvironment()
                const key =
                    instance.MEMEX_BACKUP_PASSPHRASE?.trim() ||
                    (yield* storage.readBackupRecoveryKeyFile(
                        instance.MEMEX_BACKUP_PASSPHRASE_FILE,
                    ))
                return { recoveryKey: key.trim() }
            })
        },
    }
}

export type BackupRuntime = ReturnType<typeof createBackupRuntime>
