import { ConsoleLoggerService } from '@app/common/features/core/services/console-logger-service'
import { installBlockedUrlRecovery } from './content-script-blocked-url-recovery'
import { isDefaultBlockedContentScriptUrl } from './content-script-url-policy'

const logger = new ConsoleLoggerService({ minLevel: 'debug' })

// Stage 0: a small classic script, because manifest content scripts cannot be
// ES modules. It loads the code-split content script module only on pages
// where Memex runs, so blocked pages never load the in-page UI.
const CONTENT_SCRIPT_UI_BUNDLE_FILE = 'content-script-ui.js'

interface ContentScriptUiModule {
    startContentScript(): Promise<void>
}

type ContentScriptGlobal = typeof globalThis & {
    __memex_content_script_running?: boolean
    __memex_content_script_starting?: boolean
    __memex_cleanup?: (() => void) | undefined
    __memex_content_script_startup_error?: string
}

const global = globalThis as ContentScriptGlobal

function recordStartupError(error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    global.__memex_content_script_startup_error = message
    logger.error('Content-script startup failed', { error })
}

async function startContentScriptModule() {
    if (
        global.__memex_content_script_running ||
        global.__memex_content_script_starting
    ) {
        return
    }
    global.__memex_content_script_starting = true
    try {
        const contentScriptModule = (await import(
            /* @vite-ignore */ chrome.runtime.getURL(
                CONTENT_SCRIPT_UI_BUNDLE_FILE,
            )
        )) as ContentScriptUiModule
        await contentScriptModule.startContentScript()
    } finally {
        delete global.__memex_content_script_starting
    }
}

function start() {
    if (
        global.__memex_content_script_running ||
        global.__memex_content_script_starting
    ) {
        return
    }

    if (!isDefaultBlockedContentScriptUrl(window.location.href)) {
        void startContentScriptModule().catch(recordStartupError)
        return
    }

    if (typeof global.__memex_cleanup === 'function') {
        try {
            global.__memex_cleanup()
        } catch (error) {
            logger.error('Failed to run previous memex cleanup', { error })
        }
    }

    // A single-page app can navigate away from a blocked URL; load the module
    // then.
    global.__memex_content_script_running = true
    const cleanupBlockedUrlRecovery = installBlockedUrlRecovery({
        shouldRunOnUrl: (url) => !isDefaultBlockedContentScriptUrl(url),
        resume: () => {
            cleanupBlockedUrlRecovery()
            delete global.__memex_content_script_running
            delete global.__memex_cleanup
            void startContentScriptModule().catch(recordStartupError)
        },
    })
    global.__memex_cleanup = () => {
        cleanupBlockedUrlRecovery()
        delete global.__memex_content_script_running
        delete global.__memex_cleanup
    }
}

start()
