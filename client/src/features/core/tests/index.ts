import { MemoryLoggerService } from '@app/common/features/core/services/memory-logger-service'
import { createRuntimeConfig } from '@app/common/services/runtime-config'
import { BrowserConnectionService } from '@/features/connection/services/browser-connection-service'
import { BrowserWindowScrollService } from '@/features/window-scroll/services/browser-window-scroll-service'
import { BrowserPointerTrackingService } from '@/features/ui-environment/services/browser-pointer-tracking-service'
import { BrowserNavigationService } from '@/features/search/services/browser-navigation-service'
import { AdminUpdateService } from '@/features/self-hosting/services/admin-update-service'
import { AuthStorage } from '@/features/auth/storage/auth-storage'
import { ConnectInstanceApprovalBackground } from '@/features/auth/background/connect-instance-approval-background'
import { BrowserErrorCaptureService } from '../services/browser-error-capture-service'
import type { App } from '../types'
import { createBrowserFileService } from '@/features/app-runtime/create-browser-file-service'

export interface TestAppOptions {
    fetch?: typeof globalThis.fetch
}

export interface TestApp extends App {
    services: App['services'] & {
        logger: MemoryLoggerService
    }
}

/**
 * Minimal frontend App composition for template-owned UI Logic unit tests
 * (`use-logic-test-app.tsx`). Keeps logs in memory so tests can assert on
 * logged entries without mutating global console state.
 */
export function createApp(_options: TestAppOptions = {}): TestApp {
    const logger = new MemoryLoggerService()
    const authStorage = new AuthStorage({
        sessionStorage:
            typeof window === 'undefined' ? null : window.sessionStorage,
        localStorage:
            typeof window === 'undefined' ? null : window.localStorage,
    })
    return {
        storage: { auth: authStorage },
        services: {
            logger,
            errorCapture: new BrowserErrorCaptureService(),
            runtimeConfig: createRuntimeConfig({
                environment: {
                    publicOrigin:
                        process.env.MEMEX_PUBLIC_ORIGIN ??
                        'http://127.0.0.1:54321',
                    mode: 'test',
                },
            }),
            auth: null,
            connection: new BrowserConnectionService(),
            windowScroll: new BrowserWindowScrollService(),
            browserFile: createBrowserFileService(),
            pointerTracking: new BrowserPointerTrackingService(),
            browserNavigation: new BrowserNavigationService(),
            adminUpdate: new AdminUpdateService(),
        },
        api: {
            background: null,
            connectInstanceApproval: new ConnectInstanceApprovalBackground(
                authStorage,
            ),
        },
    }
}
