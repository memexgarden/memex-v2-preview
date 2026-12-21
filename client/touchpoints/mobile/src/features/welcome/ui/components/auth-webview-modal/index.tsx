import { useNativeTokens } from '~/features/core/ui/tokens'
import * as Native from 'react-native'
import type * as React from 'react'
import type { RefObject } from 'react'
import { Modal } from 'react-native'
import { WebView } from 'react-native-webview'
import type {
    ShouldStartLoadRequest,
    WebViewMessageEvent,
    WebViewNavigation,
    WebViewOpenWindowEvent,
} from 'react-native-webview/lib/WebViewTypes'
import { MOBILE_WEBVIEW_ORIGIN_WHITELIST } from '../../mobile-webview-bridge'

type AuthWebViewState = {
    url: string
}

type AuthWebViewModalProps = {
    authWebViewRef: RefObject<WebView | null>
    authWebViewState: AuthWebViewState | null
    backgroundColor: string
    userAgent?: string
    injectedJavaScriptBeforeContentLoaded: string
    onClose: () => void
    onMessage: (event: WebViewMessageEvent) => void
    onNavigationStateChange: (navigationState: WebViewNavigation) => void
    onOpenWindow: (event: WebViewOpenWindowEvent) => void
    onShouldStartLoadWithRequest: (request: ShouldStartLoadRequest) => boolean
}

export function AuthWebViewModal({
    authWebViewRef,
    authWebViewState,
    backgroundColor,
    userAgent,
    injectedJavaScriptBeforeContentLoaded,
    onClose,
    onMessage,
    onNavigationStateChange,
    onOpenWindow,
    onShouldStartLoadWithRequest,
}: AuthWebViewModalProps) {
    return (
        <Modal
            animationType="slide"
            transparent={false}
            visible={authWebViewState != null}
            onRequestClose={onClose}
        >
            {authWebViewState ? (
                <AuthWebViewContainer $backgroundColor={backgroundColor}>
                    <WebView
                        ref={authWebViewRef}
                        source={{ uri: authWebViewState.url }}
                        originWhitelist={MOBILE_WEBVIEW_ORIGIN_WHITELIST}
                        userAgent={userAgent}
                        style={{
                            flex: 1,
                            backgroundColor,
                        }}
                        containerStyle={{
                            backgroundColor,
                        }}
                        injectedJavaScriptBeforeContentLoaded={
                            injectedJavaScriptBeforeContentLoaded
                        }
                        onMessage={onMessage}
                        onNavigationStateChange={onNavigationStateChange}
                        onOpenWindow={onOpenWindow}
                        onShouldStartLoadWithRequest={
                            onShouldStartLoadWithRequest
                        }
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
                </AuthWebViewContainer>
            ) : null}
        </Modal>
    )
}

const AuthWebViewContainer = (
    props: React.ComponentProps<typeof Native.View> & {
        $backgroundColor: string
    },
) => {
    const { $backgroundColor: _backgroundColor, style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.View
            {...rest}
            style={[{ backgroundColor: tokens.background }, { flex: 1 }, style]}
        />
    )
}
