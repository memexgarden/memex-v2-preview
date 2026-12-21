import type { BackgroundModules } from '@/background-worker/types'
import { timeDashboardLoad } from '@/utils/dashboard-load-benchmark'

async function initializeForCurrentUser(modules: BackgroundModules) {
    // Initialize auth first to ensure sync completes before other modules initialize
    await timeDashboardLoad('background-module:auth.initialize', () =>
        modules.auth.initialize(),
    )

    await Promise.allSettled(
        Object.entries(modules)
            .filter(([moduleKey]) => moduleKey !== 'auth')
            .map(([moduleKey, module]) =>
                timeDashboardLoad(
                    `background-module:${moduleKey}.initialize`,
                    () => module.initialize(),
                ),
            ),
    )

    void modules.pageInteractions.refreshForCurrentUser()
}

let lastInitializedUid: string | null | undefined = undefined
let initializingUid: string | null | undefined = undefined
let pendingInitialization: Promise<void> | null = null
export async function initializeModules(
    modules: BackgroundModules,
    uid: string | null,
): Promise<void> {
    if (pendingInitialization != null) {
        if (initializingUid === uid) {
            await pendingInitialization
            return
        }
        await pendingInitialization
    }

    if (lastInitializedUid === uid) {
        return
    }

    const initialization = (async () => {
        await initializeForCurrentUser(modules)
        lastInitializedUid = uid
    })()

    initializingUid = uid
    pendingInitialization = initialization

    try {
        await initialization
    } finally {
        if (pendingInitialization === initialization) {
            pendingInitialization = null
            initializingUid = undefined
        }
    }
}
