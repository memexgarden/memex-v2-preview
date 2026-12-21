import { createRequire } from 'node:module'

import {
    createBackendWorkflows,
    createConfiguredBackendStorage,
    type XSyncConfig,
} from '../workflows'
import { resolvePdfSourceStorageBucket } from '~/features/page-interactions/utils/resolve-pdf-source-storage-bucket'
import { createRoutedDatabaseClient } from '~/features/self-hosting/database-client'
import { createBackendServices } from '~/services'
import { createObjectStorageService } from '~/services/object-storage'
import type { TestBackendServiceOverrides } from '~/services/test'
import type { BackendContext } from '~/types'
import { getEnv, isTestMode } from '~/utils/env'

const require = createRequire(import.meta.url)

export function setupDatabaseDeps(options?: {
    testServiceOverrides?: TestBackendServiceOverrides
    forceProductionServices?: boolean
    fetch?: typeof globalThis.fetch
    services?: BackendContext['services']
    xSyncConfig?: XSyncConfig
    pdfSourceStorageBucket?: string
}): BackendContext {
    const db = createRoutedDatabaseClient(options?.fetch)
    const getServerTimestamp = () => Date.now()

    const productionServices =
        options?.services ??
        createBackendServices({
            db,
            authFetch: options?.fetch,
        })
    let services = productionServices
    if (
        !options?.services &&
        isTestMode() &&
        !options?.forceProductionServices
    ) {
        // Keep test fixtures out of the production module graph. Railway's
        // production package intentionally excludes them.
        const { createTestBackendServices } =
            require('../../services/test') as typeof import('../../services/test')
        services = {
            ...productionServices,
            ...createTestBackendServices({
                overrides: options?.testServiceOverrides,
            }),
        }
    }

    const storage = createConfiguredBackendStorage({
        initDb: () => {
            throw new Error(
                'Direct database access is no longer supported. Use the database client instead.',
            )
        },
        db,
        objectStorage: createObjectStorageService(options?.fetch),
        getServerTimestamp,
    })

    return {
        db,
        storage,
        services,
        getServerTimestamp,
        ...createBackendWorkflows({
            pdfSourceStorageBucket:
                options?.pdfSourceStorageBucket ??
                resolvePdfSourceStorageBucket(),
            db,
            storage,
            services,
            getServerTimestamp,
            xSyncConfig: options?.xSyncConfig,
            railwayWebhookSecret: getEnv('RAILWAY_WEBHOOK_SECRET').trim(),
        }),
    }
}
