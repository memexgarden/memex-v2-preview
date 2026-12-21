import {
    getPreviewMode,
    loadDemoContext,
} from './website/features/landing-page/card-preview'
import { registerUIFrontendRuntime } from '@/ui-scripts/frontend-app-runtime'
import { DiagnosticLoggerService } from '@/features/error-handling/services/diagnostic-logger-service'
import { setupStorage } from '@/storage'
import {
    createPreviewDatabaseClient,
    getAnonymousLandingDemoDatabaseClient,
    getLandingDemoDatabaseClient,
    getDatabaseClient,
    getApiUrl,
    getFunctionsUrl,
    getPublishableKey,
} from '@/setup/database-client'
import { bootPrefetch } from '@/setup/boot-prefetch'
import { getWebFunctionRequestHeaders } from '@/setup/function-request-headers'
import { createDatabaseService } from '@/storage/database-service'
import { setupBackgroundServices } from '@/services/background'
import { setupBackgroundModules } from '@/background-worker/modules'
import { DirectRpcTransport } from '@/features/web-extension-rpc/transports/direct'
import { createRpcServer, createRpcClient } from '@/features/web-extension-rpc'
import { setupWebUIServices } from './web-ui-services'
import { OptionsScriptGlobalUILogic } from '@/features/global-ui-state/ui/options-script-logic'

import type { BackgroundModuleRemoteInterfaces } from '@/background-worker/types'
import type { ContentScriptRemoteInterface } from '@/content-script/types'
import type {
    OptionsContextType,
    OptionsScriptRemoteInterface,
} from '@/options-script/types'
import { setupMockChrome } from '@/features/app-runtime/mock-chrome'
import {
    getDashboardLoadBenchmark,
    timeDashboardLoad,
} from '@/utils/dashboard-load-benchmark'
import {
    applyUIThemeToDocument,
    DEFAULT_UI_THEME_PREFERENCE,
    getStoredUIThemeSync,
    UI_THEME_STORAGE_KEY,
    resolveUIThemePreference,
    type UIThemePreference,
} from '@/utils/ui-theme-bootstrap'
import { registerStaticWebFontRuntime } from '@/features/ui-theme/ui/font-loader'
import { bindScrollbarPreference } from '@/features/ui-scrollbars/preference'
import { getWebPlatformBaseUrl } from './web-platform-base-url'
import {
    LANDING_DEMO_DEFAULT_SLUG,
    type DemoModeConfig,
} from '@app/common/features/demo-mode/types'
import { storeOAuthRelayProviderTokenFromUrl } from '@/features/auth/utils/oauth-relay-provider-token'
import { McpAppComposerService } from '@/features/chatgpt-composer/services'
import {
    getMcpAppConnection,
    McpAppSessionService,
} from '@/features/auth/services/mcp-app-session-service'
import type { McpAppSessionServiceInterface } from '@/features/auth/services/types'
import { createAppUICapabilities } from '@/ui-scripts/app-ui-capabilities'
import { isReadOnlyDemoAccountError } from '@app/common/features/demo-mode/read-only-error'
import { EXPERIMENTAL_COVERAGE_RANKING_SETTING_KEY } from '@app/common/features/search/utils'
import { shouldRunDashboardBoot } from './dashboard-boot-route'
import {
    getDashboardRouteFromUrlPathname,
    getDashboardViewIdFromCurrentUrl,
} from '@/features/dashboard/utils/dashboard-route-url'
import { isMobileDashboardWebView } from './mobile-dashboard-offline-cache'
import { getDashboardRouteBoot } from './web-app-boot-state'
import {
    exchangeOAuthCodeFromUrl,
    initializeWebPlatformAuthAndModules,
} from './web-platform-auth-bootstrap'

type SetupWebPlatformContextOptions = {
    initialTheme?: 'light' | 'dark'
    disableExtensionAuthSync?: boolean
    disableSystemThemeDetection?: boolean
    disablePersistedThemeBootstrap?: boolean
    disableDocumentThemeBootstrap?: boolean
    deferAuthBootstrap?: boolean
    disableAuthBootstrap?: boolean
    resolveRuntimeUrl?: (path: string) => string | null
    inlineIcons?: Record<string, string>
    demoMode?: DemoModeConfig | null
    anonymousLandingDemo?: boolean
}

let webPlatformContextPromise: Promise<OptionsContextType> | null = null
let resolvedWebPlatformContext: OptionsContextType | null = null

export function getResolvedWebPlatformContext(): OptionsContextType | null {
    return resolvedWebPlatformContext
}

export function canSetupWebPlatformContextSync(
    options?: SetupWebPlatformContextOptions,
): boolean {
    return (
        options?.deferAuthBootstrap === true &&
        !options.demoMode &&
        !options.anonymousLandingDemo &&
        typeof window !== 'undefined' &&
        shouldRunDashboardBoot(window.location) &&
        new URLSearchParams(window.location.search).get('xSyncConnect') !==
            '1' &&
        getDashboardRouteBoot(window.location).renderBeforeLoad
    )
}

export function setupWebPlatformContextSync(
    options?: SetupWebPlatformContextOptions,
): OptionsContextType | null {
    if (!canSetupWebPlatformContextSync(options)) return null
    void setupWebPlatformContext(options)
    return resolvedWebPlatformContext
}

export function setupWebPlatformContext(
    options?: SetupWebPlatformContextOptions,
): Promise<OptionsContextType> {
    if (!webPlatformContextPromise) {
        const pending = createWebPlatformContext(options)
        webPlatformContextPromise = pending
        // Keep the shared promise's rejection observable, and allow a later retry.
        void pending.catch(() => {
            webPlatformContextPromise = null
        })
    }
    return webPlatformContextPromise
}

async function createWebPlatformContext(
    options?: SetupWebPlatformContextOptions,
): Promise<OptionsContextType> {
    // On this path every blocking await below is skipped. Publish the context
    // before returning the already-fulfilled promise to asynchronous callers.
    const synchronous = canSetupWebPlatformContextSync(options)
    const benchmark = getDashboardLoadBenchmark()
    benchmark?.mark('setup-web-platform-context:start')
    const TAB_ID = 1

    const BASE_URL = getWebPlatformBaseUrl(
        typeof window !== 'undefined' ? window.location : null,
    )

    const demoMode = options?.demoMode ?? null
    const { isPreview, previewPreference, usePreviewLibrary } = getPreviewMode(
        demoMode,
        window.location.search,
    )
    const mockChrome = setupMockChrome({
        memoryOnly: isPreview,
        tabId: TAB_ID,
        baseUrl: BASE_URL,
        resolveRuntimeUrl: options?.resolveRuntimeUrl,
    })
    ;(globalThis as unknown as { chrome: typeof chrome }).chrome = mockChrome
    if (String(import.meta.env.VITE_IS_WEB_APP) === 'true') {
        registerStaticWebFontRuntime(mockChrome.runtime)
    }

    // The one read of the stored theme preference in the web app. On the web,
    // `settings.setLocalSetting('ui-theme')` writes the same localStorage key,
    // and the global Logic gets this value instead of reading it again.
    const bootThemePreference =
        previewPreference ??
        (options?.disablePersistedThemeBootstrap
            ? null
            : getStoredUIThemeSync()) ??
        options?.initialTheme ??
        DEFAULT_UI_THEME_PREFERENCE
    const bootTheme = resolveUIThemePreference(bootThemePreference, {
        disableSystemThemeDetection: options?.disableSystemThemeDetection,
        fallbackTheme: options?.initialTheme ?? 'dark',
    })
    if (!options?.disableDocumentThemeBootstrap) {
        applyUIThemeToDocument(bootTheme)
    }
    benchmark?.mark(`theme:bootstrapped:${bootTheme}`)

    const uiToBgTransport = new DirectRpcTransport({
        defaultContext: { callingTabId: TAB_ID },
    })
    const bgToUiTransport = new DirectRpcTransport({
        defaultContext: { callingTabId: TAB_ID },
    })
    const anonymousLandingDemo = !isPreview && !!options?.anonymousLandingDemo
    const initialLocationSearch = window.location.search
    const initialLocationHash = window.location.hash
    const mcpAppConnection = isPreview ? null : getMcpAppConnection()
    let exchangedProviderToken: string | null | undefined
    let exchangedProviderRefreshToken: string | null | undefined
    if (!isPreview && !mcpAppConnection) {
        storeOAuthRelayProviderTokenFromUrl({
            search: initialLocationSearch,
            hash: initialLocationHash,
        })
    }
    const db = isPreview
        ? createPreviewDatabaseClient()
        : demoMode
          ? getLandingDemoDatabaseClient()
          : anonymousLandingDemo
            ? getAnonymousLandingDemoDatabaseClient()
            : getDatabaseClient()
    const contentScriptRpcClient =
        createRpcClient<ContentScriptRemoteInterface>(bgToUiTransport)
    const optionsScriptRpcClient =
        createRpcClient<OptionsScriptRemoteInterface>(bgToUiTransport)
    const bgServices = setupBackgroundServices({
        webExtAPIs: mockChrome,
        db,
        getApiUrl,
        getFunctionsUrl,
        getPublishableKey,
        fetch: isPreview
            ? globalThis.fetch.bind(globalThis)
            : bootPrefetch.fetch,
        getFunctionRequestHeaders: getWebFunctionRequestHeaders,
        contentScriptRpcClient,
        optionsScriptRpcClient,
    })
    bootPrefetch.connectFailureReporter((error, context) => {
        bgServices.errorHandling.captureError(error, {
            context: `boot-prefetch:${context}`,
            errorClass: 'yellow',
        })
    })
    if (mcpAppConnection) {
        const sessionService: McpAppSessionServiceInterface =
            new McpAppSessionService(mcpAppConnection)
        try {
            const currentUser = await bgServices.auth.getCurrentUser()
            await sessionService.confirmAccount(currentUser?.uid ?? null)
            sessionService.notify('MEMEX_MCP_APP_AUTHENTICATED')
        } catch (error) {
            sessionService.notify('MEMEX_MCP_APP_AUTH_ERROR')
            throw error
        }
    }

    if (demoMode && !usePreviewLibrary) {
        const { LandingDemoSessionBackground } =
            await import('@/features/demo-mode/background/landing-demo-session-background')
        const landingDemoSession = new LandingDemoSessionBackground({
            auth: bgServices.auth,
            cloudFunctions: bgServices.cloudFunctions,
        })
        try {
            await timeDashboardLoad('auth:install-demo-session', () =>
                landingDemoSession.installSession({
                    slug: isPreview ? LANDING_DEMO_DEFAULT_SLUG : demoMode.slug,
                }),
            )
        } catch (error) {
            // Never mount a live preview without its isolated demo session.
            if (isPreview) throw error
            console.error('Failed to install landing demo auth session', error)
        }
    }

    // Explicitly exchange OAuth code if present in URL.
    // This avoids relying solely on implicit URL detection timing.
    const queryParams = new URLSearchParams(initialLocationSearch)
    const oauthCode = queryParams.get('code')
    if (!isPreview && !mcpAppConnection && oauthCode) {
        const exchanged = await exchangeOAuthCodeFromUrl({
            bgServices,
            queryParams,
            oauthCode,
        })
        exchangedProviderToken = exchanged.providerToken
        exchangedProviderRefreshToken = exchanged.providerRefreshToken
    }

    // A token fragment is taken only by the auth client's URL check (during
    // authStateReady), which accepts it only for a sign-in this page started.

    let hasRestoredInitialAuthSession = false
    const restoreInitialAuthSession = async () => {
        if (hasRestoredInitialAuthSession) {
            return
        }
        hasRestoredInitialAuthSession = true

        // Ensure the auth client finishes processing any OAuth callback tokens in the
        // URL before the app registers auth listeners or checks session state.
        try {
            await timeDashboardLoad('auth:validate-session', () =>
                bgServices.auth.authStateReady(),
            )
        } catch (error) {
            bgServices.errorHandling.captureError(error, {
                context: 'web-platform-setup:validate-session',
                errorClass: 'yellow',
            })
            console.error(
                'Failed to restore the initial auth session during web bootstrap',
                error,
            )
        }
    }

    const bootstrapAuth = !isPreview && !options?.disableAuthBootstrap

    if (bootstrapAuth && !options?.deferAuthBootstrap) {
        await restoreInitialAuthSession()
    }

    const storage = setupStorage({
        database: createDatabaseService(db),
    })

    const modules = setupBackgroundModules({
        webExtAPIs: mockChrome,
        composerService: mcpAppConnection
            ? new McpAppComposerService(mcpAppConnection)
            : undefined,
        services: bgServices,
        storage,
        contentScriptRpcClient,
        optionsScriptRpcClient,
        disableExtensionAuthSync:
            isPreview ||
            !!mcpAppConnection ||
            options?.disableExtensionAuthSync ||
            isMobileDashboardWebView(),
    })

    createRpcServer(uiToBgTransport, modules)
    if (synchronous) {
        modules.errorHandling.attachErrorListener()
    } else {
        await modules.errorHandling.initialize()
    }

    let showReadOnlyDemoAccountOverlay: (() => void) | undefined
    const rawBgModulesRpcClient =
        createRpcClient<BackgroundModuleRemoteInterfaces>(
            uiToBgTransport,
            undefined,
            {
                onError: ({ error }) => {
                    if (
                        (anonymousLandingDemo || demoMode != null) &&
                        isReadOnlyDemoAccountError(error)
                    ) {
                        showReadOnlyDemoAccountOverlay?.()
                    }
                },
            },
        )
    // Only the return from Settings → Connect X carries `xSyncConnect=1`.
    if (!isPreview && queryParams.get('xSyncConnect') === '1') {
        await rawBgModulesRpcClient.auth.storeXSyncConnectProviderTokenFromUrl({
            search: initialLocationSearch,
            hash: initialLocationHash,
        })
        await rawBgModulesRpcClient.auth.storeXSyncConnectProviderToken({
            search: initialLocationSearch,
            providerToken: exchangedProviderToken,
            providerRefreshToken: exchangedProviderRefreshToken,
        })
    }
    if (anonymousLandingDemo) {
        await restoreInitialAuthSession()
        await timeDashboardLoad('auth:bootstrap-landing-demo-user', () =>
            rawBgModulesRpcClient.auth.ensureLandingDemoUser(),
        )
    }
    // Only the interactive hero needs a live demo session.
    const demo =
        demoMode && (!isPreview || usePreviewLibrary)
            ? await loadDemoContext(
                  demoMode,
                  rawBgModulesRpcClient,
                  usePreviewLibrary,
              )
            : null
    const bgModulesRpcClient = demo?.modules ?? rawBgModulesRpcClient

    const uiServices = setupWebUIServices({
        window,
        webExtAPIs: mockChrome,
        document: document,
        bgModules: bgModulesRpcClient,
        runtimeConfig: bgServices.runtimeConfig,
        inlineIcons: options?.inlineIcons,
    })
    // The icons service initializes synchronously.
    // Icon URLs fall back to their paths, so a failure is reported only.
    void timeDashboardLoad('ui-services:icons.initialize', () =>
        uiServices.icons.initialize(),
    ).catch((error) => {
        bgServices.errorHandling.captureError(error, {
            context: 'web-platform-setup:icons.initialize',
            errorClass: 'yellow',
        })
    })

    const initialTheme: 'light' | 'dark' = bootTheme
    const initialThemePreference: UIThemePreference =
        options?.disableSystemThemeDetection && bootThemePreference === 'system'
            ? bootTheme
            : bootThemePreference

    registerUIFrontendRuntime({
        storage,
        background: bgModulesRpcClient,
        auth: bootstrapAuth ? bgServices.auth : null,
        logger: new DiagnosticLoggerService(bgServices.errorHandling),
        runtimeConfig: bgServices.runtimeConfig,
        browserFile: uiServices.browserFile,
    })
    const shouldDeferBootBundleUntilSearchSettled =
        options?.deferAuthBootstrap === true &&
        !demoMode &&
        !anonymousLandingDemo &&
        !mcpAppConnection &&
        typeof window !== 'undefined' &&
        shouldRunDashboardBoot(window.location) &&
        getDashboardRouteFromUrlPathname({
            pathname: window.location.pathname,
        }) !== 'agent-chat' &&
        getDashboardViewIdFromCurrentUrl(undefined) == null

    const previewTheme = isPreview ? new AbortController() : null
    const globalLogic = new OptionsScriptGlobalUILogic({
        disposeDemoContext:
            demo || previewTheme
                ? async () => {
                      previewTheme?.abort()
                      await demo?.dispose()
                  }
                : undefined,
        services: uiServices,
        bgModules: bgModulesRpcClient,
        rpcTransport: bgToUiTransport,
        initialInputs: {
            initialTheme,
            initialThemePreference,
            skipStoredThemePreferenceRead: true,
            disableSystemThemeDetection: options?.disableSystemThemeDetection,
            deferBootBundleUntilSearchSettled:
                shouldDeferBootBundleUntilSearchSettled,
            closeTab: () => {
                window.close()
            },
        },
    })
    showReadOnlyDemoAccountOverlay = globalLogic.showReadOnlyDemoAccountOverlay
    bindScrollbarPreference(globalLogic.plugins.settings)

    demo?.connect(globalLogic)
    // The preview keeps its own in-memory settings, but follows its host theme.
    if (previewTheme) {
        window.addEventListener(
            'storage',
            (event) => {
                if (event.key !== UI_THEME_STORAGE_KEY) return
                const theme = resolveUIThemePreference(
                    getStoredUIThemeSync() ?? DEFAULT_UI_THEME_PREFERENCE,
                )
                applyUIThemeToDocument(theme)
                globalLogic.applyHostColorTheme(theme)
            },
            { signal: previewTheme.signal },
        )
    }

    const initializeAuthAndModules = () =>
        initializeWebPlatformAuthAndModules({
            bgServices,
            modules,
            globalLogic,
            restoreInitialAuthSession,
            shouldDeferBootBundleUntilSearchSettled,
            demoMode,
            anonymousLandingDemo,
            initialLocationSearch,
        })

    if (!bootstrapAuth) {
        // Public anonymous surfaces can call skip-JWT functions without loading
        // private user state or initializing dashboard modules.
    } else if (options?.deferAuthBootstrap) {
        void initializeAuthAndModules().catch((error) => {
            console.error(
                'Failed to initialize deferred web auth bootstrap',
                error,
            )
        })
    } else {
        await initializeAuthAndModules()
    }

    const windowGlobal = window as Window & {
        memexDebug?: Record<string, unknown>
        _setExperimentalCoverageRanking?: (enabled: boolean) => Promise<void>
    }
    windowGlobal.memexDebug = {
        bgServices,
        bgModules: modules,
        storage,
        db,
    }
    windowGlobal._setExperimentalCoverageRanking = async (enabled: boolean) => {
        if (typeof enabled !== 'boolean') {
            throw new TypeError(
                '_setExperimentalCoverageRanking expects true or false',
            )
        }

        await bgModulesRpcClient.settings.setLocalSetting(
            EXPERIMENTAL_COVERAGE_RANKING_SETTING_KEY,
            enabled,
        )
        window.location.reload()
    }

    benchmark?.mark('setup-web-platform-context:done')

    const uiCapabilities = createAppUICapabilities()
    uiCapabilities.accountMenu.hideSidebarAccountActions =
        demoMode != null || anonymousLandingDemo

    resolvedWebPlatformContext = {
        uiCapabilities,
        services: uiServices,
        bgModules: bgModulesRpcClient,
        storage: {
            contentViewerFiles: storage.contentViewerFiles,
        },
        globalLogic: globalLogic,
        events: globalLogic.events,
        get globalState() {
            return globalLogic.state
        },
    }
    return resolvedWebPlatformContext
}
