import { lazy, Suspense, useRef } from 'react'
import { useNativeTokens } from '~/features/core/ui/tokens'
import * as Native from 'react-native'
import type * as React from 'react'

import { WebView } from 'react-native-webview'
import { StatusBar } from 'expo-status-bar'
import { useShareIntentContext } from 'expo-share-intent'
import {
    useNativeLogic,
    useNativeLogicInstance,
} from '~/features/core/logic/use-native-logic'
import { useAppContext } from '~/features/global-ui-state'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
    ChildWebViewLayer,
    RootContainer,
    SafeAreaContainer,
    WebViewStackContainer,
} from './welcome-screen-containers'
import { MOBILE_WEBVIEW_ORIGIN_WHITELIST } from './mobile-webview-bridge'
import { WebViewLoadingOverlay } from './components/webview-loading'
import { SavedPage } from './components/saved-page'
import { SidebarPanel } from './components/sidebar-panel'
import { WelcomeScreenLogic } from './welcome-screen-logic'
import { useWelcomeScreenSearchParams } from './mobile-app-link-context'
import { type WelcomeScreenLogicDependencies } from './welcome-screen-state'
import { CurrentAppUrlLogic } from './current-app-url-logic'
import { useNativeWindowDimensions } from './use-native-window-dimensions'
import { useIosKeyboardBottomInset } from './use-ios-keyboard-bottom-inset'

const AuthWebViewModal = lazy(async () => ({
    default: (await import('./components/auth-webview-modal')).AuthWebViewModal,
}))
const OAuthOverlayModal = lazy(async () => ({
    default: (await import('./components/oauth-overlay-modal'))
        .OAuthOverlayModal,
}))
const ImageFullscreenModal = lazy(async () => ({
    default: (await import('./components/image-fullscreen-modal'))
        .ImageFullscreenModal,
}))
const SaveFeedback = lazy(async () => ({
    default: (await import('./components/save-feedback')).SaveFeedback,
}))
const WebViewFailure = lazy(async () => ({
    default: (await import('./components/webview-failure')).WebViewFailure,
}))

export interface WelcomeScreenProps {
    onInitialPresentationReady?: () => void
}

export function WelcomeScreen({
    onInitialPresentationReady,
}: WelcomeScreenProps = {}) {
    const appContext = useAppContext()
    const tokens = useNativeTokens()
    // Subscribe the screen to auth changes. The Logic reads the session in its state reactions.
    useNativeLogicInstance(appContext.globalLogic.plugins.auth)
    const { shareIntent, resetShareIntent, isReady, hasShareIntent } =
        useShareIntentContext()
    const searchParams = useWelcomeScreenSearchParams()
    const {
        state: { currentAppUrl },
    } = useNativeLogic({
        LogicClass: CurrentAppUrlLogic,
        deps: {
            nativeLinking: appContext.services.nativeLinking,
            errorHandling: appContext.services.errorHandling,
        },
    })
    const windowDimensions = useNativeWindowDimensions(
        appContext.services.nativeHostEnvironment,
    )
    const safeAreaInsets = useSafeAreaInsets()
    const webViewRef = useRef<WebView>(null)
    const childWebViewRef = useRef<WebView>(null)
    const authWebViewRef = useRef<WebView>(null)
    const sidebarWebViewRef = useRef<WebView>(null)
    const { globalLogic, services, ...restAppContext } = appContext
    const viewModelProps = {
        tokens,
        ...restAppContext,
        shareIntent,
        resetShareIntent,
        isReady,
        hasShareIntent,
        searchParams,
        currentAppUrl,
        windowDimensions,
        nativeBottomSafeAreaInset:
            Native.Platform.OS === 'android' ? safeAreaInsets.bottom : null,
        onInitialPresentationReady,
    }
    const logicProps: Omit<
        WelcomeScreenLogicDependencies,
        'globalLogic' | 'services'
    > = {
        ...viewModelProps,
        webViewRef,
        childWebViewRef,
        authWebViewRef,
        sidebarWebViewRef,
    }
    const { logic, state } = useNativeLogic({
        LogicClass: WelcomeScreenLogic,
        deps: { globalLogic, services },
        inputs: logicProps,
    })

    const {
        childInjectedJavaScriptBeforeContentLoaded,
        childWebViewRuntimeKey,
        childWebViewUserAgent,
        closeAuthWebView,
        closeImageFullscreen,
        defaultInstanceHost,
        failedPageOpenTarget,
        handleAuthShouldStartLoad,
        handleAuthWebViewMessage,
        handleAuthWebViewNavigationStateChange,
        handleAuthWebViewOpenWindow,
        handleChildBackNavigationRequest,
        handleChildNavigationStateChange,
        handleChildOpenWindow,
        handleChildShouldStartLoad,
        handleChildWebViewError,
        handleChildWebViewHttpError,
        handleChildWebViewLoadEnd,
        handleChildWebViewLoadStart,
        handleChildWebViewMessage,
        handleChildWebViewRenderProcessGone,
        handleMainWebViewError,
        handleMainWebViewHttpError,
        handleMainWebViewRenderProcessGone,
        handleNavigationStateChange,
        handleOAuthOverlayClose,
        handleOAuthOverlayError,
        handleOAuthOverlayShouldStartLoad,
        handleOpenWindow,
        handleSaveFeedbackOpenSupport,
        handleSaveFeedbackTopUpCredits,
        handleShouldStartLoad,
        handleSidebarNavigationStateChange,
        handleSidebarOpenWindow,
        handleSidebarShouldStartLoad,
        handleSidebarWebViewLoadStart,
        handleSidebarWebViewMessage,
        handleSidebarWebViewRenderProcessGone,
        handleWebViewLoadEnd,
        handleWebViewMessage,
        isIosPlatform,
        isOutOfCreditsSaveFailure,
        mainWebViewUserAgent,
        mobileShellBackground,
        mobileShellStatusBarStyle,
        openFailedPageInBrowser,
        retryFailedSaveUrlRequest,
        returnToDashboardFromSaveFailure,
        returnToDashboardFromSaveOverlay,
        safeAreaEdges,
        saveFailureButtonBackground,
        saveFailureButtonText,
        saveFailureErrorBackground,
        saveFailureIconBackground,
        saveFailureSecondaryBorder,
        saveFailureTextPrimary,
        saveFailureTextSecondary,
        returnToDefaultInstance,
        sidebarInjectedJavaScriptBeforeContentLoaded,
        sidebarViewUrl,
        sidebarWebViewUserAgent,
        webViewInjectedJavaScriptBeforeContentLoaded,
    } = logic.getViewModel(viewModelProps, state)

    const {
        authWebViewState,
        childRuntimeErrorMessage,
        childWebViewState,
        currentWebViewUrl,
        imageFullscreenState,
        isMainWebViewLoading,
        mainWebViewError,
        mobileActionSidebarVisible,
        oauthOverlayState,
        nativeShareSavePageLoadingState,
        saveUrlRequestFailureState,
        shouldMountChildWebView,
        sidebarPanel,
    } = state
    const hasLoadedShellTheme = appContext.globalState.hasLoadedStoredColorTheme
    const renderableCurrentWebViewUrl = hasLoadedShellTheme
        ? currentWebViewUrl
        : null
    const renderableChildWebViewState = hasLoadedShellTheme
        ? childWebViewState
        : null
    const mainWebViewRuntimeKey = renderableCurrentWebViewUrl ?? undefined
    const shouldShowMainWebViewLoader =
        renderableCurrentWebViewUrl != null &&
        isMainWebViewLoading &&
        mainWebViewError == null &&
        renderableChildWebViewState == null
    const shouldShowPreRenderWebViewLoader =
        (renderableCurrentWebViewUrl == null || !hasLoadedShellTheme) &&
        isMainWebViewLoading &&
        authWebViewState == null &&
        renderableChildWebViewState == null &&
        mainWebViewError == null &&
        saveUrlRequestFailureState == null
    const childWebViewSavePageLoadingState = saveUrlRequestFailureState
        ? undefined
        : (nativeShareSavePageLoadingState ?? undefined)
    const childWebViewSavePageErrorMessage =
        renderableChildWebViewState != null
            ? (saveUrlRequestFailureState?.errorMessage ??
              childRuntimeErrorMessage ??
              undefined)
            : undefined
    const shouldRenderChildWebViewLoader =
        state.sharedSavePage == null &&
        renderableChildWebViewState != null &&
        renderableChildWebViewState.error == null &&
        (childWebViewSavePageLoadingState != null ||
            childWebViewSavePageErrorMessage != null ||
            (saveUrlRequestFailureState == null &&
                renderableChildWebViewState.isPageRevealed !== true))
    const shouldRenderSaveFeedback = Boolean(
        state.sharedSavePage == null &&
        saveUrlRequestFailureState &&
        !childWebViewSavePageErrorMessage,
    )
    const isMainWebViewKeyboardAvoidingEnabled =
        isIosPlatform &&
        state.sharedSavePage == null &&
        renderableChildWebViewState == null &&
        authWebViewState == null
    // A side panel narrows the website view to the room it leaves.
    const sidebarSideWidthPx =
        sidebarPanel.isOpen &&
        sidebarPanel.layout === 'side' &&
        sidebarPanel.sideWidthPx != null
            ? Math.min(sidebarPanel.sideWidthPx, windowDimensions.width)
            : 0
    const mainWebViewKeyboardBottomInset = useIosKeyboardBottomInset({
        enabled: isMainWebViewKeyboardAvoidingEnabled,
        windowHeight: windowDimensions.height,
    })

    return (
        <RootContainer $backgroundColor={mobileShellBackground}>
            <StatusBar hidden={false} style={mobileShellStatusBarStyle} />
            <SafeAreaContainer
                $backgroundColor={mobileShellBackground}
                edges={safeAreaEdges}
            >
                <WebViewStackContainer>
                    {renderableCurrentWebViewUrl ? (
                        <Native.View
                            style={{
                                flex: 1,
                                backgroundColor: mobileShellBackground,
                                paddingBottom: mainWebViewKeyboardBottomInset,
                            }}
                        >
                            <WebView
                                key={mainWebViewRuntimeKey}
                                importantForAccessibility={
                                    state.sharedSavePage
                                        ? 'no-hide-descendants'
                                        : 'auto'
                                }
                                accessibilityElementsHidden={
                                    state.sharedSavePage != null
                                }
                                ref={webViewRef}
                                source={{ uri: renderableCurrentWebViewUrl }}
                                originWhitelist={
                                    MOBILE_WEBVIEW_ORIGIN_WHITELIST
                                }
                                userAgent={mainWebViewUserAgent}
                                style={{
                                    flex: 1,
                                    backgroundColor: mobileShellBackground,
                                }}
                                containerStyle={{
                                    backgroundColor: mobileShellBackground,
                                }}
                                injectedJavaScriptBeforeContentLoaded={
                                    webViewInjectedJavaScriptBeforeContentLoaded
                                }
                                onShouldStartLoadWithRequest={
                                    handleShouldStartLoad
                                }
                                onMessage={handleWebViewMessage}
                                onNavigationStateChange={
                                    handleNavigationStateChange
                                }
                                onOpenWindow={handleOpenWindow}
                                onLoadEnd={handleWebViewLoadEnd}
                                onError={handleMainWebViewError}
                                onHttpError={handleMainWebViewHttpError}
                                onRenderProcessGone={
                                    handleMainWebViewRenderProcessGone
                                }
                                automaticallyAdjustContentInsets={false}
                                automaticallyAdjustsScrollIndicatorInsets={
                                    false
                                }
                                contentInsetAdjustmentBehavior="never"
                                contentInset={{
                                    top: 0,
                                    left: 0,
                                    bottom: 0,
                                    right: 0,
                                }}
                                allowsBackForwardNavigationGestures={
                                    isIosPlatform
                                }
                                scrollEnabled={!isIosPlatform}
                                bounces={false}
                                scalesPageToFit={true}
                                setBuiltInZoomControls={true}
                                setDisplayZoomControls={false}
                                pagingEnabled={false}
                                hideKeyboardAccessoryView={true}
                                {...(isIosPlatform
                                    ? {
                                          keyboardDisplayRequiresUserAction: false,
                                      }
                                    : {})}
                                sharedCookiesEnabled={true}
                                thirdPartyCookiesEnabled={true}
                                cacheEnabled={true}
                                incognito={false}
                                allowsInlineMediaPlayback={true}
                                mediaPlaybackRequiresUserAction={false}
                                javaScriptCanOpenWindowsAutomatically={true}
                                setSupportMultipleWindows={true}
                                webviewDebuggingEnabled={__DEV__}
                            />
                        </Native.View>
                    ) : null}
                    {renderableChildWebViewState &&
                    shouldMountChildWebView &&
                    mobileActionSidebarVisible != null ? (
                        <ChildWebViewLayer
                            importantForAccessibility={
                                state.sharedSavePage
                                    ? 'no-hide-descendants'
                                    : 'auto'
                            }
                            accessibilityElementsHidden={
                                state.sharedSavePage != null
                            }
                            pointerEvents={
                                renderableChildWebViewState.isPageRevealed
                                    ? 'auto'
                                    : 'none'
                            }
                            style={{
                                opacity:
                                    renderableChildWebViewState.isPageRevealed
                                        ? 1
                                        : 0,
                                right: sidebarSideWidthPx,
                            }}
                        >
                            <WebView
                                key={childWebViewRuntimeKey}
                                ref={childWebViewRef}
                                source={{
                                    uri: renderableChildWebViewState.url,
                                }}
                                originWhitelist={
                                    MOBILE_WEBVIEW_ORIGIN_WHITELIST
                                }
                                userAgent={childWebViewUserAgent}
                                style={{
                                    flex: 1,
                                    backgroundColor: mobileShellBackground,
                                }}
                                containerStyle={{
                                    backgroundColor: mobileShellBackground,
                                }}
                                injectedJavaScriptBeforeContentLoaded={
                                    childInjectedJavaScriptBeforeContentLoaded
                                }
                                onShouldStartLoadWithRequest={
                                    handleChildShouldStartLoad
                                }
                                onMessage={handleChildWebViewMessage}
                                onNavigationStateChange={
                                    handleChildNavigationStateChange
                                }
                                onOpenWindow={handleChildOpenWindow}
                                onLoadStart={handleChildWebViewLoadStart}
                                onLoadEnd={handleChildWebViewLoadEnd}
                                onError={handleChildWebViewError}
                                onHttpError={handleChildWebViewHttpError}
                                onRenderProcessGone={
                                    handleChildWebViewRenderProcessGone
                                }
                                automaticallyAdjustContentInsets={false}
                                automaticallyAdjustsScrollIndicatorInsets={
                                    false
                                }
                                contentInsetAdjustmentBehavior="never"
                                contentInset={{
                                    top: 0,
                                    left: 0,
                                    bottom: 0,
                                    right: 0,
                                }}
                                allowsBackForwardNavigationGestures={
                                    isIosPlatform
                                }
                                bounces={false}
                                scalesPageToFit={true}
                                setBuiltInZoomControls={true}
                                setDisplayZoomControls={false}
                                pagingEnabled={false}
                                hideKeyboardAccessoryView={true}
                                {...(isIosPlatform
                                    ? {
                                          keyboardDisplayRequiresUserAction: false,
                                      }
                                    : {})}
                                sharedCookiesEnabled={true}
                                thirdPartyCookiesEnabled={true}
                                cacheEnabled={true}
                                incognito={false}
                                allowsInlineMediaPlayback={true}
                                mediaPlaybackRequiresUserAction={false}
                                javaScriptCanOpenWindowsAutomatically={true}
                                setSupportMultipleWindows={true}
                                webviewDebuggingEnabled={__DEV__}
                            />
                        </ChildWebViewLayer>
                    ) : null}
                    {renderableChildWebViewState &&
                    mobileActionSidebarVisible != null ? (
                        <SidebarPanel
                            webViewRef={sidebarWebViewRef}
                            url={sidebarViewUrl}
                            reloadKey={state.sidebarViewReloadKey}
                            userAgent={sidebarWebViewUserAgent}
                            injectedJavaScriptBeforeContentLoaded={
                                sidebarInjectedJavaScriptBeforeContentLoaded
                            }
                            panel={sidebarPanel}
                            sideWidthPx={sidebarSideWidthPx}
                            backgroundColor={mobileShellBackground}
                            isIosPlatform={isIosPlatform}
                            onMessage={handleSidebarWebViewMessage}
                            onLoadStart={handleSidebarWebViewLoadStart}
                            onNavigationStateChange={
                                handleSidebarNavigationStateChange
                            }
                            onShouldStartLoadWithRequest={
                                handleSidebarShouldStartLoad
                            }
                            onOpenWindow={handleSidebarOpenWindow}
                            onRenderProcessGone={
                                handleSidebarWebViewRenderProcessGone
                            }
                        />
                    ) : null}
                    {shouldRenderChildWebViewLoader ? (
                        <WebViewLoadingOverlay
                            backgroundColor={mobileShellBackground}
                            savePageState={childWebViewSavePageLoadingState}
                            savePageErrorMessage={
                                childWebViewSavePageErrorMessage
                            }
                            errorTitle={
                                saveUrlRequestFailureState == null &&
                                childWebViewSavePageLoadingState == null
                                    ? 'Page tools failed to load'
                                    : undefined
                            }
                            foregroundColor={saveFailureTextPrimary}
                            foregroundMutedColor={saveFailureTextSecondary}
                            secondaryBorderColor={saveFailureSecondaryBorder}
                            onGoBack={returnToDashboardFromSaveOverlay}
                        />
                    ) : null}
                    {state.sharedSavePage == null &&
                    (shouldShowMainWebViewLoader ||
                        shouldShowPreRenderWebViewLoader) ? (
                        <WebViewLoadingOverlay
                            backgroundColor={mobileShellBackground}
                        />
                    ) : null}
                    {state.sharedSavePage != null ? (
                        <SavedPage
                            visible
                            screenId={state.sharedSavePage.id}
                            onPresented={logic.ensureDashboardInMainWebView}
                            processingRequestId={
                                state.sharedSavePage.processingRequestId
                            }
                            saveError={saveUrlRequestFailureState?.errorMessage}
                            saveQueue={state.linkSaveQueue}
                            onRetryQueuedSave={logic.retryQueuedSave}
                            onResumeQueue={logic.resumeSaveQueue}
                            readerReady={
                                childWebViewState?.isRuntimeReady === true &&
                                !childRuntimeErrorMessage
                            }
                            readerError={
                                childRuntimeErrorMessage ??
                                childWebViewState?.error?.description ??
                                undefined
                            }
                            canAnnotate={logic.canAnnotateSharedPage(state)}
                            getContext={logic.getSavedPageContext}
                            onBack={returnToDashboardFromSaveOverlay}
                            onAnnotate={logic.openSavedPageReader}
                            onRetrySave={logic.retryFailedSaveUrlRequest}
                        />
                    ) : null}
                    {shouldRenderSaveFeedback && saveUrlRequestFailureState ? (
                        <Suspense fallback={null}>
                            <SaveFeedback
                                failureState={saveUrlRequestFailureState}
                                sentPillState={null}
                                isOutOfCreditsFailure={
                                    isOutOfCreditsSaveFailure
                                }
                                colors={{
                                    shellBackground: mobileShellBackground,
                                    foreground: saveFailureTextPrimary,
                                    foregroundMuted: saveFailureTextSecondary,
                                    buttonBackground:
                                        saveFailureButtonBackground,
                                    buttonText: saveFailureButtonText,
                                    errorBackground: saveFailureErrorBackground,
                                    secondaryBorder: saveFailureSecondaryBorder,
                                    iconBackground: saveFailureIconBackground,
                                }}
                                onTopUpCredits={handleSaveFeedbackTopUpCredits}
                                onRetry={retryFailedSaveUrlRequest}
                                onReturnToDashboard={
                                    returnToDashboardFromSaveFailure
                                }
                                onOpenSupport={handleSaveFeedbackOpenSupport}
                            />
                        </Suspense>
                    ) : null}
                    {mainWebViewError ? (
                        <Suspense fallback={null}>
                            <WebViewFailure
                                description={mainWebViewError.description}
                                openTarget={failedPageOpenTarget}
                                onOpenInBrowser={openFailedPageInBrowser}
                                defaultInstance={
                                    defaultInstanceHost
                                        ? {
                                              host: defaultInstanceHost,
                                              isSwitching:
                                                  state.returnToDefaultInstanceState ===
                                                  'running',
                                              error: state.returnToDefaultInstanceError,
                                              onUse: returnToDefaultInstance,
                                          }
                                        : undefined
                                }
                            />
                        </Suspense>
                    ) : null}
                    {!mainWebViewError && renderableChildWebViewState?.error ? (
                        <Suspense fallback={null}>
                            <WebViewFailure
                                description={
                                    renderableChildWebViewState.error
                                        .description
                                }
                                openTarget={failedPageOpenTarget}
                                onOpenInBrowser={openFailedPageInBrowser}
                            />
                        </Suspense>
                    ) : null}
                </WebViewStackContainer>
            </SafeAreaContainer>
            {authWebViewState ? (
                <Suspense fallback={null}>
                    <AuthWebViewModal
                        authWebViewRef={authWebViewRef}
                        authWebViewState={authWebViewState}
                        backgroundColor={mobileShellBackground}
                        userAgent={mainWebViewUserAgent}
                        injectedJavaScriptBeforeContentLoaded={
                            webViewInjectedJavaScriptBeforeContentLoaded
                        }
                        onClose={closeAuthWebView}
                        onMessage={handleAuthWebViewMessage}
                        onNavigationStateChange={
                            handleAuthWebViewNavigationStateChange
                        }
                        onOpenWindow={handleAuthWebViewOpenWindow}
                        onShouldStartLoadWithRequest={handleAuthShouldStartLoad}
                    />
                </Suspense>
            ) : null}
            {oauthOverlayState ? (
                <Suspense fallback={null}>
                    <OAuthOverlayModal
                        oauthOverlayState={oauthOverlayState}
                        onClose={handleOAuthOverlayClose}
                        onShouldStartLoadWithRequest={
                            handleOAuthOverlayShouldStartLoad
                        }
                        onError={handleOAuthOverlayError}
                    />
                </Suspense>
            ) : null}
            {imageFullscreenState ? (
                <Suspense fallback={null}>
                    <ImageFullscreenModal
                        imageFullscreenState={imageFullscreenState}
                        windowDimensions={windowDimensions}
                        onClose={closeImageFullscreen}
                    />
                </Suspense>
            ) : null}
        </RootContainer>
    )
}
