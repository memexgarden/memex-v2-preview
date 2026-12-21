import { HOSTED_MEMEX_PUBLIC_ORIGIN } from '@app/common/features/self-hosting/endpoints'
import { canonicalMobileBackendOrigin } from '~/utils/backend-origin'

export interface QueuedLinkSave {
    id: string
    userId: string
    apiUrl: string
    url: string
    createdAt: number
    status: 'pending' | 'sending' | 'failed'
    error?: string
}

const V1_HOSTED_BACKEND_URL = 'https://rubctkzqxcdgkbbcprnu.supabase.co'

export function parseQueue(
    raw: string | null,
    upgrade: (entry: unknown) => unknown = (entry) => entry,
): QueuedLinkSave[] {
    if (raw == null) return []
    const value: unknown = JSON.parse(raw)
    const items = Array.isArray(value) ? value.map(upgrade) : null
    if (!items?.every(isQueuedLinkSave)) {
        throw new Error(
            'The saved-link queue could not be read. Your stored links have been kept.',
        )
    }
    return items
}

export function upgradeV1Entry(entry: unknown): unknown {
    if (!entry || typeof entry !== 'object') return entry
    const { supabaseUrl, ...rest } = entry as Record<string, unknown>
    if (typeof supabaseUrl !== 'string') return entry
    const url = canonicalMobileBackendOrigin(supabaseUrl)
    return {
        ...rest,
        apiUrl:
            url === V1_HOSTED_BACKEND_URL ? HOSTED_MEMEX_PUBLIC_ORIGIN : url,
    }
}

function isQueuedLinkSave(value: unknown): value is QueuedLinkSave {
    if (!value || typeof value !== 'object') return false
    return (
        typeof Reflect.get(value, 'id') === 'string' &&
        typeof Reflect.get(value, 'userId') === 'string' &&
        typeof Reflect.get(value, 'apiUrl') === 'string' &&
        typeof Reflect.get(value, 'url') === 'string' &&
        typeof Reflect.get(value, 'createdAt') === 'number' &&
        ['pending', 'sending', 'failed'].includes(
            Reflect.get(value, 'status'),
        ) &&
        (Reflect.get(value, 'error') === undefined ||
            typeof Reflect.get(value, 'error') === 'string')
    )
}
