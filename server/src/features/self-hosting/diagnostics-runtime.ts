import { readFile, readdir, statfs } from 'node:fs/promises'
import path from 'node:path'
import { parseIdleSleepMinutes } from '@app/common/utils/runtime-idle-sleep'
import { createObjectStorageService } from '~/services/object-storage'
import type { SelfHostedServerConfig } from './config'
import type { ReleaseRuntime } from './release-runtime'
import { resolveApiRouting } from './api-routing'

type DiagnosticCheck = {
    ok: boolean
    message: string
    details?: Record<string, unknown>
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

async function readJsonFile(filePath: string): Promise<unknown | null> {
    try {
        return JSON.parse(await readFile(filePath, 'utf8'))
    } catch (error) {
        if (
            error &&
            typeof error === 'object' &&
            'code' in error &&
            error.code === 'ENOENT'
        ) {
            return null
        }
        throw error
    }
}

async function readOperations(stateRoot: string) {
    const operationsDirectory = path.join(stateRoot, 'operations')
    const [lastBackup, lastUpdate, lastRestore, entries] = await Promise.all([
        readJsonFile(path.join(stateRoot, 'last-backup.json')),
        readJsonFile(path.join(stateRoot, 'last-update.json')),
        readJsonFile(path.join(stateRoot, 'last-restore.json')),
        readdir(operationsDirectory).catch(() => []),
    ])
    const pending = entries.filter((entry) => entry.endsWith('.json')).sort()
    const failedOperations = entries.filter((entry) =>
        entry.endsWith('.failed'),
    )
    const allFailures = await Promise.all(
        failedOperations.map(async (operation) => {
            const error = (await readJsonFile(
                path.join(
                    operationsDirectory,
                    `${operation.slice(0, -7)}.error`,
                ),
            )) as { error?: unknown; failedAt?: unknown } | null
            return {
                operation,
                error: typeof error?.error === 'string' ? error.error : null,
                failedAt:
                    typeof error?.failedAt === 'string' ? error.failedAt : null,
            }
        }),
    )

    const failures = allFailures
        .sort((left, right) =>
            (right.failedAt ?? '').localeCompare(left.failedAt ?? ''),
        )
        .slice(0, 10)

    return {
        lastBackup: lastBackup as Record<string, unknown> | null,
        lastUpdate: lastUpdate as Record<string, unknown> | null,
        lastRestore: lastRestore as Record<string, unknown> | null,
        pending,
        failures,
    }
}

export function createDiagnosticsRuntime(params: {
    config: SelfHostedServerConfig
    releaseRuntime: ReleaseRuntime
}) {
    const checkHttpService = async (input: {
        name: string
        url: string | null
        enabled?: boolean
    }): Promise<DiagnosticCheck> => {
        if (input.enabled === false) {
            return {
                ok: true,
                message: `${input.name} is disabled`,
                details: { enabled: false },
            }
        }
        if (!input.url) {
            return { ok: false, message: `${input.name} URL is missing` }
        }
        try {
            const response = await fetch(input.url, {
                signal: AbortSignal.timeout(5_000),
            })
            return response.ok
                ? { ok: true, message: `${input.name} is reachable` }
                : {
                      ok: false,
                      message: `${input.name} returned ${response.status}`,
                  }
        } catch (error) {
            return { ok: false, message: errorMessage(error) }
        }
    }

    // Workers and provider runtime sleep when idle on the native launcher and
    // under systemd (not on Railway), behind a socket that wakes them on the
    // next connection, so a probe would wake them. Same rule as the launcher's
    // resolveServiceIdleSleepMinutes.
    const sleepsWhenIdle =
        process.env.MEMEX_RUNTIME_MODE !== 'railway' &&
        parseIdleSleepMinutes(process.env.MEMEX_IDLE_SLEEP_MINUTES) !== null

    const checkSleepingService = async (input: {
        name: string
        url: string | null
        deep: boolean
        enabled?: boolean
    }): Promise<DiagnosticCheck> => {
        if (
            input.enabled === false ||
            input.deep ||
            !sleepsWhenIdle ||
            !input.url
        ) {
            return checkHttpService(input)
        }
        return {
            ok: true,
            message: `${input.name} sleeps when idle and wakes on demand; not probed`,
            details: { sleepsWhenIdle: true },
        }
    }

    // The deep check (`/health`) also asks Memex Auth to reach its database,
    // which loads Better Auth. Readiness uses the liveness route.
    const checkAuth = async (deep: boolean): Promise<DiagnosticCheck> => {
        try {
            const { authUrl } = resolveApiRouting((name) => process.env[name])
            const apiKey = process.env.MEMEX_ANON_KEY?.trim()
            if (!authUrl || !apiKey) {
                return {
                    ok: false,
                    message: 'Memex Auth environment is missing',
                }
            }
            const response = await fetch(
                new URL(
                    deep ? '/api/v1/auth/health' : '/api/v1/auth/healthz',
                    authUrl,
                ),
                {
                    headers: { 'x-memex-key': apiKey },
                    signal: AbortSignal.timeout(5_000),
                },
            )
            if (!response.ok) {
                return {
                    ok: false,
                    message: `Memex Auth health returned ${response.status}`,
                }
            }
            const health = (await response.json().catch(() => null)) as {
                status?: string
                authority?: string
                mode?: string
            } | null
            if (
                health?.status !== 'ok' ||
                health?.authority !== 'better-auth' ||
                health?.mode !== 'serve'
            ) {
                return {
                    ok: false,
                    message: `Unexpected Memex Auth health state (${health?.authority ?? 'unknown'}/${health?.mode ?? 'unknown'})`,
                }
            }
            return {
                ok: true,
                message: deep
                    ? 'Memex Better Auth is reachable and serving'
                    : 'Memex Better Auth is reachable',
            }
        } catch (error) {
            return { ok: false, message: errorMessage(error) }
        }
    }

    const checkStorage = async (): Promise<DiagnosticCheck> => {
        try {
            const { data, error } =
                await createObjectStorageService().listBuckets()
            if (error) throw error
            const names = new Set((data ?? []).map((bucket) => bucket.name))
            const required = ['images', 'media', 'pdf-assets', 'content-bodies']
            const missing = required.filter((name) => !names.has(name))
            return missing.length === 0
                ? {
                      ok: true,
                      message: 'Required storage buckets exist',
                      details: { buckets: required },
                  }
                : {
                      ok: false,
                      message: `Missing storage buckets: ${missing.join(', ')}`,
                      details: { missing },
                  }
        } catch (error) {
            return { ok: false, message: errorMessage(error) }
        }
    }

    const checkMigrations = async (): Promise<DiagnosticCheck> => {
        try {
            const status = await readJsonFile(
                path.join(params.config.stateRoot, 'migration-status.json'),
            )
            if (!status) {
                return {
                    ok: false,
                    message: 'Migration completion marker is missing',
                }
            }
            return {
                ok: true,
                message: 'Database migrations completed',
                details: status as Record<string, unknown>,
            }
        } catch (error) {
            return { ok: false, message: errorMessage(error) }
        }
    }

    const checkDisk = async (): Promise<DiagnosticCheck> => {
        try {
            const result = await statfs(params.config.stateRoot)
            const freeBytes = result.bavail * result.bsize
            return {
                ok: freeBytes >= 1024 * 1024 * 1024,
                message:
                    freeBytes >= 1024 * 1024 * 1024
                        ? 'State volume has at least 1 GB free'
                        : 'State volume has less than 1 GB free',
                details: { freeBytes },
            }
        } catch (error) {
            return { ok: false, message: errorMessage(error) }
        }
    }

    const checkFunctionsService = async (input: {
        name: string
        url: string | null
        expectedTier?: 'always-on' | 'serverless'
        timeoutMs?: number
    }): Promise<DiagnosticCheck> => {
        if (!input.url) {
            return { ok: false, message: `${input.name} URL is missing` }
        }
        try {
            const response = await fetch(new URL('/ping', input.url), {
                signal: AbortSignal.timeout(input.timeoutMs ?? 5_000),
            })
            if (!response.ok) {
                return {
                    ok: false,
                    message: `${input.name} returned ${response.status}`,
                }
            }
            const payload = (await response.json().catch(() => null)) as {
                tier?: unknown
                functions?: unknown
                snapshot?: unknown
            } | null
            if (input.expectedTier && payload?.tier !== input.expectedTier) {
                return {
                    ok: false,
                    message: `${input.name} reported unexpected tier (${String(payload?.tier ?? 'unknown')}, expected ${input.expectedTier})`,
                    details: {
                        expectedTier: input.expectedTier,
                        actualTier: payload?.tier ?? null,
                    },
                }
            }
            if (
                payload !== null &&
                typeof payload.functions === 'number' &&
                payload.functions <= 0
            ) {
                return {
                    ok: false,
                    message: `${input.name} has no loaded functions`,
                    details: {
                        tier: payload.tier ?? null,
                        functions: payload.functions,
                    },
                }
            }
            return {
                ok: true,
                message: `${input.name} is reachable`,
                ...(payload && typeof payload.tier === 'string'
                    ? {
                          details: {
                              tier: payload.tier,
                              functions:
                                  typeof payload.functions === 'number'
                                      ? payload.functions
                                      : null,
                              snapshot:
                                  typeof payload.snapshot === 'string'
                                      ? payload.snapshot
                                      : null,
                          },
                      }
                    : {}),
            }
        } catch (error) {
            return { ok: false, message: errorMessage(error) }
        }
    }

    // `deep` probes every service, waking sleeping ones, and checks the auth
    // database. Admin status and diagnostics use it; readiness does not.
    const collect = async (deep: boolean) => {
        const hasSplitFunctions = Boolean(
            params.config.upstreams.alwaysOnFunctions ||
            params.config.upstreams.serverlessFunctions,
        )
        const legacyFunctionsUrl = hasSplitFunctions
            ? null
            : (params.config.upstreams.functions ?? null)
        const [
            auth,
            storage,
            migrations,
            disk,
            functionsAlwaysOn,
            functionsServerless,
            functions,
            backgroundWorkers,
            providerRuntime,
            transcription,
            update,
            operations,
        ] = await Promise.all([
            checkAuth(deep),
            checkStorage(),
            checkMigrations(),
            checkDisk(),
            hasSplitFunctions
                ? checkFunctionsService({
                      name: 'Functions (always-on)',
                      url: params.config.upstreams.alwaysOnFunctions ?? null,
                      expectedTier: 'always-on',
                      timeoutMs: 5_000,
                  })
                : Promise.resolve(null),
            hasSplitFunctions
                ? checkFunctionsService({
                      name: 'Functions (serverless)',
                      url: params.config.upstreams.serverlessFunctions ?? null,
                      expectedTier: 'serverless',
                      timeoutMs: 15_000,
                  })
                : Promise.resolve(null),
            legacyFunctionsUrl
                ? checkFunctionsService({
                      name: 'Functions runtime',
                      url: legacyFunctionsUrl,
                      timeoutMs: 5_000,
                  })
                : Promise.resolve(null),
            checkSleepingService({
                name: 'Background workers',
                enabled: process.env.MEMEX_WORKERS_ENABLED !== 'false',
                deep,
                url: process.env.BACKGROUND_WORKERS_URL
                    ? new URL(
                          '/ping',
                          process.env.BACKGROUND_WORKERS_URL,
                      ).toString()
                    : null,
            }),
            checkSleepingService({
                name: 'Provider runtime',
                enabled: params.config.discovery.capabilities.providerRuntime,
                deep,
                url: process.env.PROVIDER_RUNTIME_URL
                    ? new URL(
                          '/health',
                          process.env.PROVIDER_RUNTIME_URL,
                      ).toString()
                    : null,
            }),
            checkHttpService({
                name: 'Transcription runtime',
                enabled:
                    params.config.discovery.capabilities.mediaTranscription ===
                    true,
                url: process.env.MEDIA_TRANSCRIPTION_SERVICE_URL
                    ? new URL(
                          '/ping',
                          process.env.MEDIA_TRANSCRIPTION_SERVICE_URL,
                      ).toString()
                    : null,
            }),
            params.releaseRuntime.current(),
            readOperations(params.config.stateRoot),
        ])
        const checks: Record<string, DiagnosticCheck> = {
            auth,
            storage,
            migrations,
            disk,
            ...(functionsAlwaysOn ? { functionsAlwaysOn } : {}),
            ...(functionsServerless ? { functionsServerless } : {}),
            ...(functions ? { functions } : {}),
            backgroundWorkers,
            providerRuntime,
            transcription,
        }
        const ready = Object.values(checks).every((check) => check.ok)

        return {
            generatedAt: new Date().toISOString(),
            ready,
            instance: {
                instanceId: params.config.discovery.instanceId,
                displayName: params.config.discovery.displayName,
                publicOrigin: params.config.discovery.publicOrigin,
                serverVersion: params.config.discovery.serverVersion,
                protocolVersion: params.config.discovery.protocolVersion,
                schemaVersion: params.config.schemaVersion,
            },
            runtime: {
                nodeVersion: process.version,
                platform: process.platform,
                architecture: process.arch,
                uptimeSeconds: Math.round(process.uptime()),
                memory: process.memoryUsage(),
                storageMode:
                    process.env.MEMEX_STORAGE_MODE ??
                    (process.env.MEMEX_OBJECT_STORAGE_BACKEND === 's3'
                        ? 's3'
                        : 'local'),
            },
            checks,
            update: update.state,
            operations,
            capabilities: params.config.discovery.capabilities,
        }
    }

    return {
        snapshot: () => collect(true),
        async publicReadiness() {
            const status = await collect(false)
            return {
                ready: status.ready,
                instanceId: status.instance.instanceId,
                checks: Object.fromEntries(
                    Object.entries(status.checks).map(([key, value]) => [
                        key,
                        value.ok,
                    ]),
                ),
            }
        },
    }
}

export type DiagnosticsRuntime = ReturnType<typeof createDiagnosticsRuntime>
