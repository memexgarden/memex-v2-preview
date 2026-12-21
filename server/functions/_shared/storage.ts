/// <reference lib="deno.ns" />
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import type { Database as EdgeDatabase } from './vendored/common/storage/database.types.ts'
import type { ObjectStorageServiceInterface } from './vendored/server-src/services/object-storage.ts'
import { createBackendStorage } from './vendored/server-src/storage/index.ts'
import type { BackendStorageModules } from './vendored/server-src/storage/types.ts'

export type EdgeStorageModules = BackendStorageModules

export function createEdgeStorage(
    db: SupabaseClient<EdgeDatabase>,
    objectStorage: ObjectStorageServiceInterface,
    getServerTimestamp: () => number,
): EdgeStorageModules {
    return createBackendStorage({
        db,
        objectStorage,
        getServerTimestamp,
        initDb: () => {
            throw new Error('Use database storage')
        },
    })
}
