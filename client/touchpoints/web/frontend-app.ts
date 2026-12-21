import { ConsoleLoggerService } from '@app/common/features/core/services/console-logger-service'
import type { FrontendAppRuntime } from '@/features/app-runtime/create-frontend-app'
import {
    disposeUIFrontendRuntime,
    getUIFrontendRuntime,
    registerUIFrontendRuntime,
} from '@/ui-scripts/frontend-app-runtime'
import type { OptionsContextType } from '@/options-script/types'
import { getUntracked } from 'proxy-compare'
import { InitializationCancelledError } from '@app/common/features/core/logic/logic'
import { BackgroundSentryErrorHandler } from '@/features/error-handling/services/sentry'

import { shouldRunDashboardBoot } from './dashboard-boot-route'
import { getDashboardRouteBoot } from './web-app-boot-state'
import type { WebsiteBootResult } from './website-entry-logic'

const websiteSetupErrors = new BackgroundSentryErrorHandler({
    logger: new ConsoleLoggerService({ minLevel: 'debug' }),
})

export function captureWebsiteSetupError(error: unknown): void {
    websiteSetupErrors.captureError(error, {
        context: 'web-app:website-context-setup',
        errorClass: 'red',
    })
}

export const DASHBOARD_SETUP_OPTIONS = { deferAuthBootstrap: true }
export const loadDashboardModule = () => import('@/features/dashboard/ui')
type DashboardModule = Awaited<ReturnType<typeof loadDashboardModule>>
export type DashboardBoot = WebsiteBootResult<DashboardModule> & {
    href: string
}

let dashboardBoot: Promise<DashboardBoot | undefined> | undefined

export function preloadDashboardBoot(loading?: {
    platform: Promise<
        Pick<
            typeof import('./web-platform-setup'),
            'canSetupWebPlatformContextSync' | 'setupWebPlatformContext'
        >
    >
    dashboard: ReturnType<typeof loadDashboardModule>
    isAskRoute?: boolean
}): Promise<DashboardBoot | undefined> | undefined {
    if (
        typeof window === 'undefined' ||
        !shouldRunDashboardBoot(window.location) ||
        new URLSearchParams(window.location.search).get('xSyncConnect') ===
            '1' ||
        !getDashboardRouteBoot(window.location).renderBeforeLoad
    )
        return undefined
    if (dashboardBoot) return dashboardBoot

    const href = window.location.href
    const setup = (loading?.platform ?? import('./web-platform-setup')).then(
        (platform) => {
            if (
                href !== window.location.href ||
                !platform.canSetupWebPlatformContextSync(
                    DASHBOARD_SETUP_OPTIONS,
                )
            )
                return null
            return platform.setupWebPlatformContext(DASHBOARD_SETUP_OPTIONS)
        },
    )
    const dashboard = (loading?.dashboard ?? loadDashboardModule()).then(
        async (dashboardModule) => {
            const { preloadAgentChatView, preloadSearchComponent } =
                await import('@/ui-scripts/app-ui-capabilities')
            if (loading?.isAskRoute) {
                await Promise.all([
                    dashboardModule.preloadDashboardAIChatRouteSurface(),
                    preloadAgentChatView(),
                ]).catch(() => {})
            } else {
                await preloadSearchComponent().catch(() => {})
            }
            return dashboardModule
        },
    )
    dashboardBoot = Promise.allSettled([setup, dashboard]).then(
        ([context, routeModule]) => {
            if (context.status === 'rejected')
                return { href, context, routeModule }
            if (!context.value) return undefined
            return {
                href,
                context: { status: 'fulfilled' as const, value: context.value },
                routeModule,
            }
        },
    )
    return dashboardBoot
}

// The first runtime was composed with the real auth and storage services by
// platform setup. A disposed frontend runtime cannot be started a second time.
type WebsiteRuntime = {
    runtime: FrontendAppRuntime
    owners: number
    disposed: boolean
    onPageHide?: (event: PageTransitionEvent) => void
}
const contextRuntimes = new WeakMap<OptionsContextType, WebsiteRuntime>()

function getWebsiteRuntime(context: OptionsContextType): WebsiteRuntime {
    const key = getUntracked(context) ?? context
    let entry = contextRuntimes.get(key)
    if (!entry || entry.disposed) {
        const previous = entry?.runtime.app
        if (previous?.services.auth) {
            // ExtUIContextProvider reads the same registry. Its nested
            // provider must see the new runtime with the original services.
            registerUIFrontendRuntime({
                background: key.bgModules,
                storage: previous.storage,
                auth: previous.services.auth,
                logger: previous.services.logger,
                runtimeConfig: previous.services.runtimeConfig,
                browserFile: previous.services.browserFile,
            })
        }
        entry = {
            runtime: getUIFrontendRuntime(key),
            owners: 0,
            disposed: false,
        }
        contextRuntimes.set(key, entry)
    }
    return entry
}

export function startWebsiteContextApp(
    context: OptionsContextType,
): FrontendAppRuntime {
    const entry = getWebsiteRuntime(context)
    const dispose = () => {
        if (entry.disposed) return
        entry.disposed = true
        if (entry.onPageHide)
            window.removeEventListener('pagehide', entry.onPageHide)
        disposeUIFrontendRuntime(getUntracked(context) ?? context)
    }
    if (!entry.onPageHide) {
        entry.runtime.start()
        entry.onPageHide = (event) => {
            if (!event.persisted) dispose()
        }
        window.addEventListener('pagehide', entry.onPageHide)
    }
    entry.owners++
    let released = false
    return {
        ...entry.runtime,
        dispose() {
            if (released) return
            released = true
            entry.owners--
            // A replacement route (or Strict Mode) can acquire this same app in this commit.
            queueMicrotask(() => {
                if (entry.owners === 0) dispose()
            })
        },
    }
}

const startedGlobalLogics = new WeakSet<OptionsContextType['globalLogic']>()

/**
 * Starts the context's global UI Logic once for the page and cleans it up when
 * the page goes away. The routes mount their providers with an `external`
 * lifecycle: a route change unmounts one route's providers before the next
 * route mounts its own, and a per-route owner would close the Logic in that
 * gap, after which it ignores every state change (such as a sign-in).
 */
export function startWebsiteGlobalLogic(context: OptionsContextType): void {
    const globalLogic = getUntracked(context.globalLogic) ?? context.globalLogic
    if (startedGlobalLogics.has(globalLogic)) return
    startedGlobalLogics.add(globalLogic)
    void globalLogic.initialize().catch((error: unknown) => {
        if (!(error instanceof InitializationCancelledError)) {
            console.error('Global UI initialization failed', error)
            void Promise.reject(error)
        }
    })
    const handlePageHide = (event: PageTransitionEvent) => {
        if (event.persisted) return
        window.removeEventListener('pagehide', handlePageHide)
        void globalLogic.cleanup()
    }
    window.addEventListener('pagehide', handlePageHide)
}

export function getWebsiteContextApp(context: OptionsContextType) {
    return getWebsiteRuntime(context).runtime.app
}
