import type { RefObject } from 'react'
import * as Native from 'react-native'
import { WebView } from 'react-native-webview'
import type {
    ShouldStartLoadRequest,
    WebViewMessageEvent,
    WebViewNavigation,
    WebViewNavigationEvent,
    WebViewOpenWindowEvent,
    WebViewRenderProcessGoneEvent,
} from 'react-native-webview/lib/WebViewTypes'
import { MOBILE_WEBVIEW_ORIGIN_WHITELIST } from '../../mobile-webview-bridge'
import type { MobileSidebarPanelState } from '../../welcome-screen-state'

export interface SidebarPanelProps {
    webViewRef: RefObject<WebView | null>
    url: string
    reloadKey: number
    userAgent?: string
    injectedJavaScriptBeforeContentLoaded: string
    panel: MobileSidebarPanelState
    /** The side panel's width, already fitted to the window. */
    sideWidthPx: number
    backgroundColor: string
    isIosPlatform: boolean
    onMessage: (event: WebViewMessageEvent) => void
    onLoadStart: (event: WebViewNavigationEvent) => void
    onNavigationStateChange: (navigationState: WebViewNavigation) => void
    onShouldStartLoadWithRequest: (request: ShouldStartLoadRequest) => boolean
    onOpenWindow: (event: WebViewOpenWindowEvent) => void
    onRenderProcessGone: (event: WebViewRenderProcessGoneEvent) => void
}

/**
 * The sidebar view: Memex's sidebar page on the instance origin, next to or
 * over the website view. It stays mounted while the website view is, so it
 * serves the page's highlights, and is hidden and untouchable until open.
 * `overlay` covers the website view and the page draws its own sheet and
 * backdrop on a transparent background; `side` sits right of the website view.
 */
export function SidebarPanel(props: SidebarPanelProps) {
    const { webViewRef } = props
    const isOpen = props.panel.isOpen && props.panel.layout != null
    const isSide = isOpen && props.panel.layout === 'side'
    const webViewBackground = isSide ? props.backgroundColor : 'transparent'
    return (
        <Native.View
            pointerEvents={isOpen ? 'auto' : 'none'}
            accessibilityElementsHidden={!isOpen}
            importantForAccessibility={isOpen ? 'auto' : 'no-hide-descendants'}
            style={[
                {
                    position: 'absolute',
                    top: 0,
                    right: 0,
                    bottom: 0,
                    zIndex: isOpen ? 20 : 5,
                    opacity: isOpen ? 1 : 0,
                },
                isSide ? { width: props.sideWidthPx } : { left: 0 },
            ]}
        >
            <WebView
                key={props.reloadKey}
                ref={webViewRef}
                source={{ uri: props.url }}
                originWhitelist={MOBILE_WEBVIEW_ORIGIN_WHITELIST}
                userAgent={props.userAgent}
                style={{ flex: 1, backgroundColor: webViewBackground }}
                containerStyle={{ backgroundColor: webViewBackground }}
                injectedJavaScriptBeforeContentLoaded={
                    props.injectedJavaScriptBeforeContentLoaded
                }
                onMessage={props.onMessage}
                onLoadStart={props.onLoadStart}
                onNavigationStateChange={props.onNavigationStateChange}
                onShouldStartLoadWithRequest={
                    props.onShouldStartLoadWithRequest
                }
                onOpenWindow={props.onOpenWindow}
                onRenderProcessGone={props.onRenderProcessGone}
                automaticallyAdjustContentInsets={false}
                automaticallyAdjustsScrollIndicatorInsets={false}
                contentInsetAdjustmentBehavior="never"
                bounces={false}
                hideKeyboardAccessoryView={true}
                {...(props.isIosPlatform
                    ? { keyboardDisplayRequiresUserAction: false }
                    : {})}
                sharedCookiesEnabled={true}
                cacheEnabled={true}
                incognito={false}
                javaScriptCanOpenWindowsAutomatically={false}
                setSupportMultipleWindows={true}
                webviewDebuggingEnabled={__DEV__}
            />
        </Native.View>
    )
}
