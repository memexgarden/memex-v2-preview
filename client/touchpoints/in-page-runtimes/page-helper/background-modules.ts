import type { BackgroundModuleRemoteInterfaces } from '@/background-worker/types'
import type { ErrorHandlingBackgroundEvent } from '@/features/error-handling/background/types'
import type { ErrorHandlingServiceInterface } from '@/features/error-handling/services/types'
import { PAGE_HELPER_ALLOWED_CALLS } from '@/features/mobile-browser/page-bridge/protocol'
import {
    createRpcClientForModule,
    type RpcTransport,
} from '@/features/web-extension-rpc'
import type {
    PageHelperBrowserServiceInterface,
    PageHelperInstagramPreferenceStorageInterface,
} from '@/features/in-page-ui/page-helper/types'

/** Events of the modules the page helper has no relay for go nowhere. */
const UNRELAYED_MODULE_EVENTS = {
    listen: () => () => {},
    emitDetached: () => {},
    emit: () => Promise.resolve(),
}

/**
 * The background modules of the mobile page helper. The page holds no
 * session and no backend: the calls in `PAGE_HELPER_ALLOWED_CALLS` go over
 * the app's relay to the sidebar view, which checks each one against the
 * page. These operations run in the page itself:
 * - `errorHandling` events go to the app's error reporting
 * - `webExtension.notifyWhenCustomElementDefined`: the helper runs in the
 *   page's own world, so it watches the page's custom element registry
 * - `webExtension.openTab` navigates the current website view
 * - the Instagram muted preference lives in the page's own storage, as the
 *   extension keeps it
 *
 * Every other method rejects at once instead of reaching the sidebar view,
 * and no background-module events are relayed to the page.
 */
export function createPageHelperBackgroundModules(params: {
    transport: RpcTransport
    errorHandling: ErrorHandlingServiceInterface
    browser: PageHelperBrowserServiceInterface
    instagramPreference: PageHelperInstagramPreferenceStorageInterface
}): BackgroundModuleRemoteInterfaces {
    const { transport, errorHandling, browser, instagramPreference } = params
    const relayedModules = new Map<string, Record<string, unknown>>()
    for (const [moduleName, methodNames] of Object.entries(
        PAGE_HELPER_ALLOWED_CALLS,
    )) {
        const client = createRpcClientForModule<
            Record<string, Record<string, unknown>>
        >(transport, moduleName)
        relayedModules.set(
            moduleName,
            Object.fromEntries(
                (methodNames as readonly string[]).map((methodName) => [
                    methodName,
                    client[methodName],
                ]),
            ),
        )
    }
    const localModules: Record<string, Record<string, unknown>> = {
        errorHandling: {
            events: {
                ...UNRELAYED_MODULE_EVENTS,
                emitDetached: (event: ErrorHandlingBackgroundEvent) =>
                    reportErrorHandlingEvent(errorHandling, event),
                emit: async (event: ErrorHandlingBackgroundEvent) =>
                    reportErrorHandlingEvent(errorHandling, event),
            },
        },
        webExtension: {
            notifyWhenCustomElementDefined: (args) =>
                browser.notifyWhenCustomElementDefined(args),
            openTab: (args) => browser.openTab(args),
        } satisfies PageHelperBrowserServiceInterface,
        instagram: {
            getVideoMutedPreference: async () => instagramPreference.get(),
            setVideoMutedPreference: async (muted: boolean) =>
                instagramPreference.set(muted),
        },
    }
    const createModule = (moduleName: string) =>
        new Proxy(
            {},
            {
                get: (_target, methodName) => {
                    if (
                        typeof methodName !== 'string' ||
                        methodName === 'then'
                    ) {
                        return undefined
                    }
                    const method =
                        localModules[moduleName]?.[methodName] ??
                        relayedModules.get(moduleName)?.[methodName]
                    if (method) {
                        return method
                    }
                    if (methodName === 'events') {
                        return UNRELAYED_MODULE_EVENTS
                    }
                    return () =>
                        Promise.reject(
                            new Error(
                                `${moduleName}.${methodName} is not available in the mobile page helper`,
                            ),
                        )
                },
            },
        )
    const modules = new Map<string, object>()
    return new Proxy(
        {},
        {
            get: (_target, moduleName) => {
                if (typeof moduleName !== 'string' || moduleName === 'then') {
                    return undefined
                }
                let module = modules.get(moduleName)
                if (!module) {
                    module = createModule(moduleName)
                    modules.set(moduleName, module)
                }
                return module
            },
        },
    ) as BackgroundModuleRemoteInterfaces
}

function reportErrorHandlingEvent(
    errorHandling: ErrorHandlingServiceInterface,
    event: ErrorHandlingBackgroundEvent,
): void {
    if (event.type === 'captureError') {
        errorHandling.captureError(event.error, event.options)
        return
    }
    errorHandling.captureMessage(event.message, event.options)
}
