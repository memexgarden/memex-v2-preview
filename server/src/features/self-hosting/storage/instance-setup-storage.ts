import { randomUUID } from 'node:crypto'
import {
    mkdir,
    readFile,
    readdir,
    rename,
    rm,
    writeFile,
} from 'node:fs/promises'
import path from 'node:path'
import { Effect } from 'effect'
import { z } from 'zod'
import type { InstanceBackupUpdate } from '@app/common/features/self-hosting/backup-settings'
import {
    parseEnvFile,
    updateEnvironment,
} from '../../../../launcher/storage-environment.mjs'
import type { BackendDatabaseClient } from '../../../types/database'
import {
    EMBEDDED_CHUNK_ROLES_BY_TYPE,
    UNEMBEDDED_CHUNK_ROLES,
} from '../../search/indexing/shared/embedded-chunk-roles'

const CHUNK_ROLE_PARAMS = {
    p_skipped_roles: [...UNEMBEDDED_CHUNK_ROLES],
    p_embedded_roles_by_type: EMBEDDED_CHUNK_ROLES_BY_TYPE,
}

// setup/server.mjs, the setup server of earlier installs, wrote the same field.
const pendingSetupSchema = z.object({
    awaitingFeatures: z.literal(true),
})

function isMissingFile(error: unknown): boolean {
    return (
        !!error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 'ENOENT'
    )
}

async function readJsonFile(filePath: string): Promise<unknown> {
    try {
        return JSON.parse(await readFile(filePath, 'utf8'))
    } catch (error) {
        if (isMissingFile(error)) return null
        throw error
    }
}

async function replaceFile(filePath: string, contents: string) {
    const temporary = `${filePath}.${randomUUID()}.tmp`
    try {
        await writeFile(temporary, contents, { flag: 'wx', mode: 0o600 })
        await rename(temporary, filePath)
    } finally {
        await rm(temporary, { force: true })
    }
}

const BACKUP_REQUEST_PREFIX = 'backup-request-'

function readJsonEffect<T>(filename: string): Effect.Effect<T | null, unknown> {
    return Effect.gen(function* () {
        const raw = yield* Effect.tryPromise({
            try: () => readFile(filename, 'utf8'),
            catch: (error) => error,
        }).pipe(
            Effect.catch((error) =>
                isMissingFile(error)
                    ? Effect.succeed(null)
                    : Effect.fail(error),
            ),
        )
        if (raw === null) return null
        return yield* Effect.try({
            try: () => JSON.parse(raw) as T,
            catch: (error) => error,
        })
    })
}

function writeJsonFileEffect(
    filename: string,
    value: unknown,
): Effect.Effect<void, unknown> {
    return Effect.gen(function* () {
        yield* Effect.tryPromise({
            try: () => mkdir(path.dirname(filename), { recursive: true }),
            catch: (error) => error,
        })
        const temporary = `${filename}.${randomUUID()}.tmp`
        const serialized = yield* Effect.try({
            try: () => `${JSON.stringify(value, null, 2)}\n`,
            catch: (error) => error,
        })
        yield* Effect.tryPromise({
            try: () =>
                writeFile(temporary, serialized, {
                    flag: 'wx',
                    mode: 0o600,
                }),
            catch: (error) => error,
        })
        yield* Effect.tryPromise({
            try: () => rename(temporary, filename),
            catch: (error) => error,
        })
    })
}

// The instance env file, setup marker, search backfill queries, and backup files.
export class InstanceSetupStorage {
    private readonly markerPath: string
    private readonly legacyMarkerPath: string
    private readonly backupSettingsPath: string
    private readonly operationsDirectory: string

    constructor(
        private readonly stateRoot: string,
        private readonly envPath: string | undefined,
        private readonly database: BackendDatabaseClient,
        operationsDirectory = path.join(stateRoot, 'operations'),
    ) {
        this.markerPath = path.join(stateRoot, 'instance-setup.json')
        this.legacyMarkerPath = path.join(
            stateRoot,
            '.memex-setup-complete.json',
        )
        this.backupSettingsPath = path.join(stateRoot, 'backup-settings.json')
        this.operationsDirectory = operationsDirectory
    }

    get canWriteEnvironment(): boolean {
        return !!this.envPath
    }

    // An install without a marker is older than this step, so it is not pending:
    // the step would replace the provider settings it already has.
    async isInstanceSetupPending(): Promise<boolean> {
        const marker =
            (await readJsonFile(this.markerPath)) ??
            (await readJsonFile(this.legacyMarkerPath))
        return pendingSetupSchema.safeParse(marker).success
    }

    async writeInstanceSetupPending(): Promise<void> {
        await replaceFile(
            this.markerPath,
            `${JSON.stringify({ awaitingFeatures: true }, null, 2)}\n`,
        )
    }

    async writeInstanceSetupComplete(adminEmail: string): Promise<void> {
        await replaceFile(
            this.markerPath,
            `${JSON.stringify(
                { completedAt: new Date().toISOString(), adminEmail },
                null,
                2,
            )}\n`,
        )
    }

    async readEnvironment(): Promise<Record<string, string | undefined>> {
        if (!this.envPath) {
            throw new Error('This deployment has no writable env file')
        }
        return parseEnvFile(await readFile(this.envPath, 'utf8'))
    }

    async hasEnvironmentValue(names: string[]): Promise<boolean> {
        const values = await this.readEnvironment()
        return names.some((name) => values[name]?.trim())
    }

    // Writes the values and reports whether the file changed.
    async updateEnvironment(values: Record<string, string>): Promise<boolean> {
        if (!this.envPath) {
            throw new Error('This deployment has no writable env file')
        }
        const source = await readFile(this.envPath, 'utf8')
        const updated = updateEnvironment(source, values)
        if (updated === source) return false
        await replaceFile(this.envPath, updated)
        return true
    }

    countUnembeddedContent(includeUnreadPdfs: boolean): Effect.Effect<number> {
        return Effect.gen({ self: this }, function* () {
            const { data, error } = yield* Effect.promise((signal) =>
                this.database
                    .rpc('count_unembedded_content', {
                        ...CHUNK_ROLE_PARAMS,
                        p_include_unread_pdfs: includeUnreadPdfs,
                    })
                    .abortSignal(signal),
            )
            if (error) return yield* Effect.die(error)
            return data
        })
    }

    /** Returns how many chunks it queued, at most `limit`. */
    queueUnembeddedChunks(limit: number): Effect.Effect<number> {
        return Effect.gen({ self: this }, function* () {
            const { data, error } = yield* Effect.promise(() =>
                this.database.rpc('queue_unembedded_search_chunks', {
                    ...CHUNK_ROLE_PARAMS,
                    p_limit: limit,
                }),
            )
            if (error) return yield* Effect.die(error)
            return data
        })
    }

    /** PDFs whose pages were never read; returns how many pages it queued. */
    queueUnreadPdfPages(): Effect.Effect<number> {
        return Effect.gen({ self: this }, function* () {
            const { data, error } = yield* Effect.promise(() =>
                this.database.rpc('queue_unread_pdf_pages'),
            )
            if (error) return yield* Effect.die(error)
            return data
        })
    }

    readBackupSettings(): Effect.Effect<InstanceBackupUpdate | null, unknown> {
        return readJsonEffect<InstanceBackupUpdate>(this.backupSettingsPath)
    }

    saveBackupSettings(
        settings: InstanceBackupUpdate,
    ): Effect.Effect<void, unknown> {
        return writeJsonFileEffect(this.backupSettingsPath, settings)
    }

    /** The runner picks the request up from the operations folder. */
    queueBackupRequest(request: {
        reason: 'manual' | 'scheduled'
        instanceId: string
    }): Effect.Effect<{ requestId: string }, unknown> {
        return Effect.gen({ self: this }, function* () {
            const requestId = randomUUID()
            yield* writeJsonFileEffect(
                path.join(
                    this.operationsDirectory,
                    `${BACKUP_REQUEST_PREFIX}${requestId}.json`,
                ),
                {
                    requestId,
                    operation: 'backup',
                    reason: request.reason,
                    instanceId: request.instanceId,
                    requestedAt: new Date().toISOString(),
                },
            )
            return { requestId }
        })
    }

    hasPendingBackupRequest(): Effect.Effect<boolean, unknown> {
        return Effect.gen({ self: this }, function* () {
            const entries = yield* Effect.tryPromise({
                try: () => readdir(this.operationsDirectory),
                catch: (error) => error,
            }).pipe(Effect.catch(() => Effect.succeed([] as string[])))
            return entries.some(
                (entry) =>
                    entry.startsWith(BACKUP_REQUEST_PREFIX) &&
                    entry.endsWith('.json'),
            )
        })
    }

    readLastBackupCompletedAt(): Effect.Effect<string | null, unknown> {
        return Effect.gen({ self: this }, function* () {
            const last = yield* readJsonEffect<{ completedAt?: string }>(
                path.join(this.stateRoot, 'last-backup.json'),
            )
            return last?.completedAt ?? null
        })
    }

    /** Newest first; a run that has not finished has no metadata yet. */
    listCompletedBackups(): Effect.Effect<string[], unknown> {
        return Effect.gen({ self: this }, function* () {
            const directory = path.join(this.stateRoot, 'backups')
            const entries = yield* Effect.tryPromise({
                try: () => readdir(directory, { withFileTypes: true }),
                catch: (error) => error,
            }).pipe(Effect.catch(() => Effect.succeed([])))
            const completed = yield* Effect.all(
                entries
                    .filter((entry) => entry.isDirectory())
                    .map(({ name }) =>
                        Effect.map(
                            readJsonEffect(
                                path.join(directory, name, 'metadata.json'),
                            ),
                            (metadata) => (metadata ? [name] : []),
                        ),
                    ),
                { concurrency: 'unbounded' },
            )
            return completed.flat().toSorted().toReversed()
        })
    }

    readBackupRecoveryKeyFile(
        filename?: string,
    ): Effect.Effect<string, unknown> {
        return Effect.tryPromise({
            try: () =>
                readFile(
                    filename ||
                        path.join(this.stateRoot, 'backup-recovery-key'),
                    'utf8',
                ),
            catch: (error) => error,
        })
    }
}
