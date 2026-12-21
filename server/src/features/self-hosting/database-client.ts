import { createClient } from '@supabase/supabase-js'
import type { BackendDatabase } from '../../types/database'
import { getEnv, requireEnv } from '../../utils/env'
import { resolveApiRouting } from './api-routing'

export function createRoutedDatabaseClient(
    fetchImpl = globalThis.fetch,
    key = requireEnv('MEMEX_SERVICE_ROLE_KEY'),
    authorization?: string,
) {
    const routing = resolveApiRouting(getEnv)
    return createClient<BackendDatabase>(routing.publicUrl, key, {
        auth: { persistSession: false, autoRefreshToken: false },
        global: {
            fetch: routing.clientFetch(fetchImpl),
            ...(authorization
                ? { headers: { Authorization: authorization } }
                : {}),
        },
    })
}
