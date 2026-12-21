import type { ErrorHandlingReport } from '@/features/error-handling/services/callback'
import {
    MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE,
    type MobileContentScriptErrorReportMessage,
} from '@/features/mobile-browser/ui/mobile-browser-messages'
import type { SidebarRuntimeStage1Handoff } from './stage-handoff'

// Shared by both stages of the mobile page helper.

/**
 * What the app sets on the page before it injects the page helper. It holds
 * no session, key or backend address: the page is a third-party website.
 */
export interface SidebarRuntimeConfig {
    savedUrl?: string
    runtimeVersion?: string
}

export type MobileRuntimeGlobal = typeof globalThis & {
    __vite_plugin_react_preamble_installed__?: boolean
    chrome?: typeof chrome
    __memexMobileSavedUrl?: string
    __memexSidebarRuntimeConfig?: SidebarRuntimeConfig
    __memexSidebarRuntimeBootPromise?: Promise<void>
    __memexSidebarRuntimeMounted?: boolean
    __memexSidebarRuntimeMountedVersion?: string
    __memexSidebarRuntimeStage1?: SidebarRuntimeStage1Handoff
    ['__memex_cleanup']?: () => Promise<void>
}

export const SIDEBAR_RUNTIME_TAB_ID = 1
const SIDEBAR_RUNTIME_Z_INDEX = 2147483646
export const mobileMountCss = `position: fixed; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; z-index: ${SIDEBAR_RUNTIME_Z_INDEX}; opacity: 1 !important;`

export const isMobileYoutubeCleanupUrl = (url: string): boolean => {
    try {
        const parsedUrl = new URL(url)
        const hostname = parsedUrl.hostname.toLowerCase()
        return (
            hostname === 'youtu.be' ||
            hostname.endsWith('.youtu.be') ||
            ((hostname === 'youtube.com' ||
                hostname.endsWith('.youtube.com')) &&
                (parsedUrl.pathname.startsWith('/watch') ||
                    parsedUrl.pathname.startsWith('/shorts') ||
                    parsedUrl.pathname.startsWith('/embed')))
        )
    } catch {
        return false
    }
}

export const postMobileBridgeMessage = (message: unknown): void => {
    const bridge = (
        window as Window & {
            ReactNativeWebView?: {
                postMessage(message: string): void
            }
        }
    ).ReactNativeWebView
    if (typeof bridge?.postMessage !== 'function') {
        return
    }
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- React Native WebView bridge postMessage takes one string argument with no targetOrigin
    bridge.postMessage(JSON.stringify(message))
}

export const getErrorMessage = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

// The app reports the runtime's errors to its own Sentry.
export const postErrorReport = (report: ErrorHandlingReport): void => {
    const message: MobileContentScriptErrorReportMessage =
        report.type === 'message'
            ? {
                  type: MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE,
                  kind: 'message',
                  message: report.message,
                  context: report.context,
              }
            : {
                  type: MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE,
                  kind: 'error',
                  message: getErrorMessage(report.error) || 'Unknown error',
                  name:
                      report.error instanceof Error
                          ? report.error.name
                          : undefined,
                  stack:
                      report.error instanceof Error
                          ? report.error.stack
                          : undefined,
                  context: report.context,
                  errorClass: report.errorClass,
              }
    postMobileBridgeMessage(message)
}

export const waitForDocumentBody = (): Promise<void> => {
    if (document.body) {
        return Promise.resolve()
    }
    return new Promise((resolve) => {
        let observer: MutationObserver | null = null
        const finish = () => {
            if (!document.body) {
                return
            }
            observer?.disconnect()
            document.removeEventListener('DOMContentLoaded', finish)
            resolve()
        }
        observer = new MutationObserver(finish)
        observer.observe(document.documentElement, {
            childList: true,
            subtree: true,
        })
        document.addEventListener('DOMContentLoaded', finish, { once: true })
    })
}

/**
 * Runs a runtime entry once per page: a new runtime version reloads the page,
 * a repeated injection of the mounted runtime only reports the URL.
 */
export async function runSidebarRuntimeEntry(
    bootOnce: (global: MobileRuntimeGlobal) => Promise<void>,
): Promise<void> {
    const global = globalThis as MobileRuntimeGlobal
    const requestedRuntimeVersion =
        global.__memexSidebarRuntimeConfig?.runtimeVersion
    const shouldRestartForRuntimeVersion =
        requestedRuntimeVersion != null &&
        global.__memexSidebarRuntimeMounted === true &&
        global.__memexSidebarRuntimeMountedVersion !== requestedRuntimeVersion
    if (shouldRestartForRuntimeVersion) {
        try {
            await global['__memex_cleanup']?.()
        } catch {
            // Reloading clears any listeners orphaned by a legacy runtime.
        }
        window.location.reload()
        return
    }
    if (global.__memexSidebarRuntimeMounted) {
        global.__memexSidebarRuntimeStage1?.handleUrlChanged(
            window.location.href,
        )
        postMobileBridgeMessage({
            type: MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE,
        })
        postMobileBridgeMessage({
            type: MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE,
        })
        return
    }
    if (global.__memexSidebarRuntimeBootPromise) {
        return global.__memexSidebarRuntimeBootPromise
    }
    global.__memexSidebarRuntimeBootPromise = bootOnce(global).finally(() => {
        global.__memexSidebarRuntimeBootPromise = undefined
    })
    return global.__memexSidebarRuntimeBootPromise
}
