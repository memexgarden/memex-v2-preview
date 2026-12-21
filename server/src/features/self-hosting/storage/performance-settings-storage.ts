import {
    mkdir,
    readFile,
    readdir,
    rename,
    stat,
    writeFile,
} from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import {
    memexPerformanceSettingsDocumentSchema,
    memexPerformanceSettingValueSchema,
    type MemexPerformanceOperationResult,
    type MemexPerformancePendingRequest,
    type MemexPerformanceSettingsDocument,
    type MemexPerformanceSettingValue,
} from '@app/common/features/self-hosting/performance'

const PERFORMANCE_REQUEST_PREFIX = 'performance-request-'

const performanceOperationRequestSchema = z.object({
    requestId: z.string().min(1),
    operation: z.literal('performance'),
    instanceId: z.string().min(1),
    requestedAt: z.string().datetime(),
    values: z.record(z.string(), memexPerformanceSettingValueSchema),
    changedSettingIds: z.array(z.string().min(1)),
    restartServices: z.array(z.string().min(1)),
})

export type PerformanceOperationRequestDocument = z.infer<
    typeof performanceOperationRequestSchema
>

const operationErrorSchema = z.object({
    failedAt: z.string().datetime().optional(),
    error: z.string().min(1).optional(),
})

function isEnoent(error: unknown): boolean {
    return (
        error !== null &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 'ENOENT'
    )
}

async function writeJsonAtomically(
    filePath: string,
    payload: unknown,
): Promise<void> {
    await mkdir(path.dirname(filePath), { recursive: true })
    const temporaryPath = `${filePath}.tmp`
    await writeFile(temporaryPath, `${JSON.stringify(payload, null, 2)}\n`, {
        mode: 0o600,
    })
    await rename(temporaryPath, filePath)
}

function extractRequestIdFromFilename(filename: string): string {
    return filename
        .replace(/^performance-request-/, '')
        .replace(/(\.json)?\.(complete|failed)$/, '')
        .replace(/\.json$/, '')
}

export class PerformanceSettingsStorage {
    private writeQueue: Promise<void> = Promise.resolve()

    constructor(
        private readonly settingsFilePath: string,
        private readonly operationsDirectory: string,
    ) {}

    async readCurrentSettings(): Promise<MemexPerformanceSettingsDocument | null> {
        try {
            const raw = await readFile(this.settingsFilePath, 'utf8')
            return memexPerformanceSettingsDocumentSchema.parse(JSON.parse(raw))
        } catch (error) {
            if (isEnoent(error)) return null
            throw error
        }
    }

    async listOperationEntries(): Promise<string[]> {
        try {
            return await readdir(this.operationsDirectory)
        } catch (error) {
            if (isEnoent(error)) return []
            throw error
        }
    }

    async findPendingFilenames(): Promise<string[]> {
        const entries = await this.listOperationEntries()
        return entries
            .filter(
                (entry) =>
                    entry.startsWith(PERFORMANCE_REQUEST_PREFIX) &&
                    entry.endsWith('.json'),
            )
            .sort()
    }

    async readPendingRequest(): Promise<MemexPerformancePendingRequest | null> {
        const pendingFiles = await this.findPendingFilenames()
        if (pendingFiles.length === 0) return null

        const filename = pendingFiles[pendingFiles.length - 1]
        if (!filename) return null

        const filePath = path.join(this.operationsDirectory, filename)
        try {
            const raw = await readFile(filePath, 'utf8')
            const parsed = performanceOperationRequestSchema.parse(
                JSON.parse(raw),
            )
            return {
                requestId: parsed.requestId,
                requestedAt: parsed.requestedAt,
                changedSettingIds: parsed.changedSettingIds,
                restartServices: parsed.restartServices,
            }
        } catch (error) {
            if (isEnoent(error)) return null
            const fileStat = await stat(filePath).catch(() => null)
            return {
                requestId: extractRequestIdFromFilename(filename),
                requestedAt: (fileStat?.mtime ?? new Date()).toISOString(),
                changedSettingIds: [],
                restartServices: [],
            }
        }
    }

    async readLastResult(): Promise<MemexPerformanceOperationResult | null> {
        const entries = await this.listOperationEntries()
        const finishedFiles = entries.filter(
            (entry) =>
                entry.startsWith(PERFORMANCE_REQUEST_PREFIX) &&
                (entry.endsWith('.complete') || entry.endsWith('.failed')),
        )
        if (finishedFiles.length === 0) return null

        const candidates = await Promise.all(
            finishedFiles.map(async (filename) => {
                const filePath = path.join(this.operationsDirectory, filename)
                const fileStat = await stat(filePath).catch(() => null)
                if (!fileStat) return null

                const status: 'complete' | 'failed' = filename.endsWith(
                    '.complete',
                )
                    ? 'complete'
                    : 'failed'

                let requestId = extractRequestIdFromFilename(filename)
                try {
                    const raw = await readFile(filePath, 'utf8')
                    const parsed = performanceOperationRequestSchema.safeParse(
                        JSON.parse(raw),
                    )
                    if (parsed.success) {
                        requestId = parsed.data.requestId
                    }
                } catch {
                    // Fall back to filename-derived requestId.
                }

                let finishedAt = fileStat.mtime.toISOString()
                let errorMessage: string | undefined

                if (status === 'failed') {
                    const errorFilename = `${filename.slice(0, -'.failed'.length)}.error`
                    const errorPath = path.join(
                        this.operationsDirectory,
                        errorFilename,
                    )
                    try {
                        const rawError = await readFile(errorPath, 'utf8')
                        const parsedError = operationErrorSchema.safeParse(
                            JSON.parse(rawError),
                        )
                        if (parsedError.success) {
                            if (parsedError.data.failedAt) {
                                finishedAt = parsedError.data.failedAt
                            }
                            if (parsedError.data.error) {
                                errorMessage = parsedError.data.error
                            }
                        }
                    } catch {
                        // Companion .error file is optional if the runner failed before writing it.
                    }
                }

                const parsedFinishedMs = Date.parse(finishedAt)
                const sortMs = Number.isFinite(parsedFinishedMs)
                    ? parsedFinishedMs
                    : fileStat.mtimeMs

                const result: MemexPerformanceOperationResult =
                    status === 'failed' && errorMessage
                        ? {
                              requestId,
                              status,
                              finishedAt,
                              error: errorMessage,
                          }
                        : {
                              requestId,
                              status,
                              finishedAt,
                          }

                return { sortMs, filename, result }
            }),
        )

        const validCandidates = candidates.filter(
            (candidate): candidate is NonNullable<typeof candidate> =>
                candidate !== null,
        )
        if (validCandidates.length === 0) return null

        validCandidates.sort((left, right) => {
            if (right.sortMs !== left.sortMs) return right.sortMs - left.sortMs
            return right.filename.localeCompare(left.filename)
        })

        return validCandidates[0]?.result ?? null
    }

    async enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
        const resultPromise = this.writeQueue.catch(() => undefined).then(task)
        this.writeQueue = resultPromise.then(
            () => undefined,
            () => undefined,
        )
        return resultPromise
    }

    async writeSettingsAndOperation(params: {
        settings: MemexPerformanceSettingsDocument
        operation: {
            requestId: string
            instanceId: string
            requestedAt: string
            values: Record<string, MemexPerformanceSettingValue>
            changedSettingIds: string[]
            restartServices: string[]
        }
    }): Promise<void> {
        await writeJsonAtomically(this.settingsFilePath, params.settings)

        const operationPayload: PerformanceOperationRequestDocument = {
            requestId: params.operation.requestId,
            operation: 'performance',
            instanceId: params.operation.instanceId,
            requestedAt: params.operation.requestedAt,
            values: params.operation.values,
            changedSettingIds: params.operation.changedSettingIds,
            restartServices: params.operation.restartServices,
        }
        const operationPath = path.join(
            this.operationsDirectory,
            `${PERFORMANCE_REQUEST_PREFIX}${params.operation.requestId}.json`,
        )
        await writeJsonAtomically(operationPath, operationPayload)
    }
}
