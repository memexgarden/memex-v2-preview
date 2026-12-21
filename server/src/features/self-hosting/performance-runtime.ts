import { randomUUID } from 'node:crypto'
import {
    MEMEX_PERFORMANCE_SETTINGS_VERSION,
    buildPerformanceUpdateSchema,
    memexPerformanceCatalogueSchema,
    type MemexPerformanceCatalogue,
    type MemexPerformanceSettingValue,
    type MemexPerformanceSettingsDocument,
    type MemexPerformanceStatusResponse,
} from '@app/common/features/self-hosting/performance'
import performanceProfilesJson from '../../../launcher/performance-profiles.json' with { type: 'json' }
import type { SelfHostedServerConfig } from './config'
import { RequestBodyError } from './http'
import type { PerformanceSettingsStorage } from './storage/performance-settings-storage'

const performanceCatalogue: MemexPerformanceCatalogue =
    memexPerformanceCatalogueSchema.parse(performanceProfilesJson)

const performanceUpdateSchema =
    buildPerformanceUpdateSchema(performanceCatalogue)

function computeChangedSettingIds(params: {
    catalogue: MemexPerformanceCatalogue
    current: MemexPerformanceSettingsDocument | null
    nextValues: Record<string, MemexPerformanceSettingValue>
}): string[] {
    if (!params.current) {
        return params.catalogue.settings.map((setting) => setting.id)
    }
    return params.catalogue.settings
        .filter(
            (setting) =>
                params.current?.values[setting.id] !==
                params.nextValues[setting.id],
        )
        .map((setting) => setting.id)
}

function computeRestartServices(params: {
    catalogue: MemexPerformanceCatalogue
    changedSettingIds: string[]
}): string[] {
    const changedSet = new Set(params.changedSettingIds)
    const services: string[] = []
    const seen = new Set<string>()
    for (const setting of params.catalogue.settings) {
        if (!changedSet.has(setting.id)) continue
        for (const service of setting.restartServices) {
            if (!seen.has(service)) {
                seen.add(service)
                services.push(service)
            }
        }
    }
    return services
}

export function createPerformanceRuntime(params: {
    config: SelfHostedServerConfig
    storage: PerformanceSettingsStorage
}) {
    const getStatus = async (): Promise<MemexPerformanceStatusResponse> => {
        const [current, pending, lastResult] = await Promise.all([
            params.storage.readCurrentSettings(),
            params.storage.readPendingRequest(),
            params.storage.readLastResult(),
        ])
        return {
            catalogue: performanceCatalogue,
            current,
            pending,
            lastResult,
        }
    }

    return {
        getStatus,
        async apply(
            adminEmail: string,
            input: unknown,
        ): Promise<MemexPerformanceStatusResponse> {
            const parsed = performanceUpdateSchema.parse(input)
            const nextValues = parsed.values as Record<
                string,
                MemexPerformanceSettingValue
            >

            await params.storage.enqueueWrite(async () => {
                const pendingFiles = await params.storage.findPendingFilenames()
                if (pendingFiles.length > 0) {
                    throw new RequestBodyError(
                        'A performance settings change is already pending',
                        409,
                    )
                }

                const current = await params.storage.readCurrentSettings()
                const changedSettingIds = computeChangedSettingIds({
                    catalogue: performanceCatalogue,
                    current,
                    nextValues,
                })
                const restartServices = computeRestartServices({
                    catalogue: performanceCatalogue,
                    changedSettingIds,
                })

                const nowIso = new Date().toISOString()
                const requestId = randomUUID()
                const settings: MemexPerformanceSettingsDocument = {
                    version: MEMEX_PERFORMANCE_SETTINGS_VERSION,
                    preset: parsed.preset,
                    values: nextValues,
                    updatedAt: nowIso,
                    updatedBy: adminEmail,
                }

                await params.storage.writeSettingsAndOperation({
                    settings,
                    operation: {
                        requestId,
                        instanceId: params.config.discovery.instanceId,
                        requestedAt: nowIso,
                        values: nextValues,
                        changedSettingIds,
                        restartServices,
                    },
                })
            })

            return getStatus()
        },
    }
}

export type PerformanceRuntime = ReturnType<typeof createPerformanceRuntime>
