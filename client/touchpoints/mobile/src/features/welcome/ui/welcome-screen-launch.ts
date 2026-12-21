import { buildMobileWebViewUrl } from './mobile-webview-bridge'
import { extractOAuthCallbackUrl } from '../utils/auth-callback-routing'
import {
    extractFirstHttpUrl,
    getSharedHttpUrlFromShareIntent,
} from './mobile-share-intent'
import {
    createInitialSharedUrlChildWebViewState,
    shouldSkipMobileSharePageTools,
} from './mobile-save-url-state'
import {
    createMobileSaveUrlRequestId,
    getFirstParamValue,
    getMobileContentScriptSourceKey,
    resolveInitialWelcomeWebViewUrl,
} from '../utils/screen-helpers'
import type {
    WelcomeScreenLogicDeps,
    WelcomeScreenLogicProps,
    WelcomeScreenState,
} from './welcome-screen-state'

export function resolveWelcomeScreenShareLaunch(
    props: WelcomeScreenLogicProps,
    shareExtensionKey: string,
    hasResolvedInitialShareIntent: boolean,
) {
    const initialRouteParamUrl = getFirstParamValue(props.searchParams.dataUrl)
    const initialRouteParamShareKey =
        initialRouteParamUrl === shareExtensionKey ||
        initialRouteParamUrl === 'memexShareKey'
    let nativeShareRouteType: 'media' | 'file' | null = null
    if (props.currentAppUrl) {
        try {
            const routeType = new URL(props.currentAppUrl, 'memex://').hash
                .replace(/^#/, '')
                .trim()
            if (routeType === 'media' || routeType === 'file') {
                nativeShareRouteType = routeType
            }
        } catch {
            nativeShareRouteType = null
        }
    }
    const hasNativeDashboardFileShareRoute =
        initialRouteParamShareKey && nativeShareRouteType != null
    const hasShareIntentFiles =
        props.hasShareIntent &&
        (props.shareIntent.files ?? []).some(
            (file) =>
                typeof file.path === 'string' && file.path.trim().length > 0,
        )
    const hasDashboardFileShareIntent =
        hasNativeDashboardFileShareRoute || hasShareIntentFiles
    const initialSharedUrl =
        (props.hasShareIntent
            ? getSharedHttpUrlFromShareIntent(props.shareIntent)
            : undefined) ??
        (initialRouteParamUrl && !initialRouteParamShareKey
            ? extractFirstHttpUrl(initialRouteParamUrl)
            : undefined)
    const initialNativeShareSaveUrl =
        initialRouteParamShareKey || hasDashboardFileShareIntent
            ? undefined
            : initialSharedUrl
    return {
        initialRouteParamUrl,
        initialRouteParamShareKey,
        nativeShareRouteType,
        hasNativeDashboardFileShareRoute,
        hasShareIntentFiles,
        hasDashboardFileShareIntent,
        initialSharedUrl,
        initialNativeShareSaveUrl,
        initialNativeShareShouldSkipPageTools: initialNativeShareSaveUrl
            ? shouldSkipMobileSharePageTools(initialNativeShareSaveUrl)
            : false,
        shouldWaitForInitialShareIntent:
            initialRouteParamShareKey &&
            !hasResolvedInitialShareIntent &&
            !hasNativeDashboardFileShareRoute,
    }
}

export function getWelcomeScreenWebViewUrl(
    services: WelcomeScreenLogicDeps['services'],
    path: '/dashboard' | '/auth',
) {
    return buildMobileWebViewUrl(
        services.nativeRuntime.getMobileWebAppUrl(path),
        {
            mobilePlatform: services.nativeRuntime.platform,
            mobileOAuthCallbackUrl:
                services.nativeRuntime.getMobileOAuthCallbackUrl(),
        },
    )
}

export function getWelcomeScreenInitialWebViewUrl(
    services: WelcomeScreenLogicDeps['services'],
    props: WelcomeScreenLogicProps,
    launch: ReturnType<typeof resolveWelcomeScreenShareLaunch>,
) {
    return resolveInitialWelcomeWebViewUrl({
        initialSharedUrl: launch.initialNativeShareShouldSkipPageTools
            ? undefined
            : launch.initialNativeShareSaveUrl,
        shouldWaitForInitialShareIntent: launch.shouldWaitForInitialShareIntent,
        mobileDashboardUrl: getWelcomeScreenWebViewUrl(services, '/dashboard'),
        mobileAuthUrl: getWelcomeScreenWebViewUrl(services, '/auth'),
        mobilePlatform: services.nativeRuntime.platform,
        rawOAuthCallbackUrl:
            getFirstParamValue(props.searchParams.oauthCallbackUrl) ??
            (props.currentAppUrl
                ? extractOAuthCallbackUrl(props.currentAppUrl)
                : null) ??
            undefined,
        mobileOAuthCallbackUrl:
            services.nativeRuntime.getMobileOAuthCallbackUrl(),
    })
}

/** The screen's state at launch: the share it was opened with and the URL its WebView loads. */
export function createWelcomeScreenInitialState(
    deps: WelcomeScreenLogicDeps & {
        initialInputs: WelcomeScreenLogicProps
    },
): WelcomeScreenState {
    const launch = resolveWelcomeScreenShareLaunch(
        deps.initialInputs,
        deps.services.nativeRuntime.shareExtensionKey,
        false,
    )
    const initialWebViewUrl = getWelcomeScreenInitialWebViewUrl(
        deps.services,
        deps.initialInputs,
        launch,
    )

    return {
        loadContentScriptState: 'pristine',
        loadContentScriptError: null,
        loadSidebarVisibilityState: 'pristine',
        loadSidebarVisibilityError: null,
        openSaveUrlTopUpState: 'pristine',
        openSaveUrlTopUpError: null,
        openSaveUrlSupportState: 'pristine',
        openSaveUrlSupportError: null,
        returnToDefaultInstanceState: 'pristine',
        returnToDefaultInstanceError: null,
        forwardedShareItems: [],
        linkSaveQueue: { items: [], error: null },
        sharedSavePage: launch.initialNativeShareSaveUrl
            ? {
                  id: createMobileSaveUrlRequestId(),
                  url: launch.initialNativeShareSaveUrl,
              }
            : null,
        forwardedShareNonce: undefined,
        oauthOverlayState: null,
        authWebViewState: null,
        imageFullscreenState: null,
        currentWebViewUrl: initialWebViewUrl,
        mobileContentScriptSource: null,
        mobileContentScriptSourceKey: getMobileContentScriptSourceKey(null),
        mobileContentScriptManifestRuntimeVersion: null,
        mainWebViewError: null,
        pendingSharedSaveUrl: launch.initialNativeShareSaveUrl ?? null,
        nativeShareSavePageLoadingState: launch.initialNativeShareSaveUrl
            ? 'saving'
            : null,
        childRuntimeErrorMessage: null,
        saveUrlRequestFailureState: null,
        saveUrlSentPillState: null,
        childWebViewState:
            launch.initialNativeShareSaveUrl &&
            !launch.initialNativeShareShouldSkipPageTools
                ? createInitialSharedUrlChildWebViewState(
                      launch.initialNativeShareSaveUrl,
                  )
                : null,
        childDocumentReadyState: null,
        isWebViewLoaded: false,
        isMainWebViewLoading:
            initialWebViewUrl != null || launch.shouldWaitForInitialShareIntent,
        hasResolvedInitialAuthState: false,
        mobileActionSidebarVisible: true,
        shouldMountChildWebView: false,
        sidebarPanel: { isOpen: false, layout: null, sideWidthPx: null },
        sidebarViewReloadKey: 0,
    }
}
