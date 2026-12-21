import type { QdrantSearchStorage } from '../storage/qdrant-search-storage'
import { compileDirectQdrantUserScope } from './qdrant-scope'

// Shared across dashboard tabs and requests in one functions process.
// Skip speculative reads under load instead of queuing work behind a search.
const MAX_ACTIVE_WARM_UPS = 2
const MAX_RECENT_LIBRARIES = 512
const WARM_UP_INTERVAL_MS = 120_000
const recentLibraries = new Map<string, number>()
const activeWarmUps = new Set<AbortController>()
let foregroundSearches = 0

export function beginForegroundSearch(): () => void {
    foregroundSearches++
    for (const controller of activeWarmUps) controller.abort()
    return () => {
        foregroundSearches--
    }
}

export async function warmQdrantLibrary(
    storage: QdrantSearchStorage,
    userId: string,
    signal: AbortSignal,
): Promise<void> {
    if (
        signal.aborted ||
        foregroundSearches ||
        activeWarmUps.size >= MAX_ACTIVE_WARM_UPS
    ) {
        return
    }
    const key = `${storage.getSyncTarget()}:${userId}`
    const now = Date.now()
    const lastStart = recentLibraries.get(key)
    if (lastStart !== undefined && now - lastStart < WARM_UP_INTERVAL_MS) return

    const { filter } = compileDirectQdrantUserScope(userId)
    recentLibraries.delete(key)
    recentLibraries.set(key, now)
    if (recentLibraries.size > MAX_RECENT_LIBRARIES) {
        const oldest = recentLibraries.keys().next()
        if (!oldest.done) recentLibraries.delete(oldest.value)
    }

    const controller = new AbortController()
    const cancel = () => controller.abort()
    signal.addEventListener('abort', cancel, { once: true })
    activeWarmUps.add(controller)
    try {
        await storage.warmLibraryIndex(filter, controller.signal)
    } catch (error) {
        if (!controller.signal.aborted) throw error
    } finally {
        signal.removeEventListener('abort', cancel)
        activeWarmUps.delete(controller)
    }
}
