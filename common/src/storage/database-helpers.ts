import type { CommonDataClient } from './database-client-types'
import type { CommonStorageModuleDeps } from './types'
import { assertAuthenticatedUserId } from './auth-assertion'

export const getDatabaseClient = (
    deps: CommonStorageModuleDeps,
): CommonDataClient => {
    return deps.storage
}

export const requireUserId = (userId: string | null | undefined): string =>
    assertAuthenticatedUserId(userId)

export const getNowIso = (now?: number): string =>
    new Date(now ?? Date.now()).toISOString()

export const mapTimestamps = (row: {
    created_at?: string | number | null
    updated_at?: string | number | null
}) => ({
    created_at:
        row.created_at != null
            ? typeof row.created_at === 'number'
                ? row.created_at
                : new Date(row.created_at).getTime()
            : Date.now(),
    updated_at:
        row.updated_at != null
            ? typeof row.updated_at === 'number'
                ? row.updated_at
                : new Date(row.updated_at).getTime()
            : Date.now(),
})
