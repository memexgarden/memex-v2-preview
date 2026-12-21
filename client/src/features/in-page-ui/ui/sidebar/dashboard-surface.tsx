import { lazySurface } from '@/features/global-ui-state/ui/full-screen-overlay/lazy-surface'
import { Spinner as LoadingIndicator } from '@/features/core/ui/coss/spinner'
import type { ErrorHandlingBackgroundRemoteInterface } from '@/features/error-handling/background/types'
import {
    preloadAgentChatView,
    preloadSearchComponent,
} from '@/ui-scripts/app-ui-capabilities'

// Not suspending, so a Dashboard whose code the ribbon already loaded renders
// at once instead of after React's Suspense reveal throttle.
export const SidebarDashboard = lazySurface(
    async () => (await import('@/features/dashboard/ui')).Dashboard,
    {
        fallback: (
            <div
                className={'absolute inset-0 grid place-items-center'}
                role="status"
                aria-label="Loading"
            >
                <LoadingIndicator />
            </div>
        ),
    },
)

/**
 * Loads the code of the Dashboard and of the routes the ribbon opens, without
 * mounting anything, so no search or data load runs.
 */
export function preloadSidebarDashboard(
    errorHandling: ErrorHandlingBackgroundRemoteInterface,
): void {
    void Promise.all([
        SidebarDashboard.preload(),
        import('@/features/dashboard/ui').then((module) =>
            Promise.all([
                module.preloadDashboardAIChatRouteSurface(),
                module.preloadDashboardNotesRouteSurface(),
            ]),
        ),
        preloadSearchComponent(),
        preloadAgentChatView(),
    ]).catch((error: unknown) => {
        errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: 'Sidebar Dashboard preloading',
                errorClass: 'yellow',
            },
        })
    })
}
