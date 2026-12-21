import {
    nativeRadius,
    nativeSpace,
    nativeText,
    useNativeTokens,
} from '~/features/core/ui/tokens'
import * as Native from 'react-native'
import type * as React from 'react'
import { ActivityIndicator, Modal, Pressable } from 'react-native'
import { WebView } from 'react-native-webview'
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes'
import type { SupportedMobileOAuthProvider } from '../../mobile-webview-bridge'

type MobileOAuthOverlayState = {
    authorizeUrl: string
    provider: SupportedMobileOAuthProvider
    error?: string | null
}

type OAuthOverlayModalProps = {
    oauthOverlayState: MobileOAuthOverlayState | null
    onClose: () => void
    onShouldStartLoadWithRequest: (request: ShouldStartLoadRequest) => boolean
    onError: (description: string) => void
}

export function OAuthOverlayModal({
    oauthOverlayState,
    onClose,
    onShouldStartLoadWithRequest,
    onError,
}: OAuthOverlayModalProps) {
    const tokens = useNativeTokens()

    return (
        <Modal
            animationType="slide"
            transparent={true}
            visible={oauthOverlayState != null}
            onRequestClose={onClose}
        >
            <OAuthOverlayBackdrop>
                <OAuthOverlayCard>
                    <OAuthOverlayHeader>
                        <OAuthOverlayTitle>
                            Continue with{' '}
                            {oauthOverlayState?.provider === 'google'
                                ? 'Google'
                                : oauthOverlayState?.provider === 'apple'
                                  ? 'Apple'
                                  : 'Twitter'}
                        </OAuthOverlayTitle>
                        <OAuthOverlayCloseButton
                            accessibilityRole="button"
                            onPress={onClose}
                        >
                            <OAuthOverlayCloseText>Close</OAuthOverlayCloseText>
                        </OAuthOverlayCloseButton>
                    </OAuthOverlayHeader>
                    {oauthOverlayState ? (
                        <WebView
                            source={{ uri: oauthOverlayState.authorizeUrl }}
                            style={{
                                flex: 1,
                                backgroundColor: tokens.background,
                            }}
                            onShouldStartLoadWithRequest={
                                onShouldStartLoadWithRequest
                            }
                            startInLoadingState={true}
                            renderLoading={() => (
                                <OAuthOverlayLoading>
                                    <ActivityIndicator
                                        color={tokens.foreground}
                                    />
                                </OAuthOverlayLoading>
                            )}
                            sharedCookiesEnabled={true}
                            thirdPartyCookiesEnabled={true}
                            webviewDebuggingEnabled={__DEV__}
                            onError={(event) =>
                                onError(
                                    event.nativeEvent.description ||
                                        'OAuth login failed',
                                )
                            }
                        />
                    ) : null}
                    {oauthOverlayState?.error ? (
                        <OAuthOverlayErrorBanner>
                            <OAuthOverlayErrorText>
                                {oauthOverlayState.error}
                            </OAuthOverlayErrorText>
                        </OAuthOverlayErrorBanner>
                    ) : null}
                </OAuthOverlayCard>
            </OAuthOverlayBackdrop>
        </Modal>
    )
}

const OAuthOverlayBackdrop = (
    props: React.ComponentProps<typeof Native.View> & {},
) => {
    const { style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.View
            {...rest}
            style={[
                styles.oAuthOverlayBackdrop,
                { backgroundColor: tokens.background },
                { flex: 1 },
                style,
            ]}
        />
    )
}

const OAuthOverlayCard = (
    props: React.ComponentProps<typeof Native.View> & {},
) => {
    const { style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.View
            {...rest}
            style={[
                styles.oAuthOverlayCard,
                { backgroundColor: tokens.background },
                { overflow: 'hidden' },
                style,
            ]}
        />
    )
}

const OAuthOverlayErrorBanner = (
    props: React.ComponentProps<typeof Native.View> & {},
) => {
    const { style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.View
            {...rest}
            style={[
                styles.oAuthOverlayErrorBanner,
                { backgroundColor: tokens.background },
                {},
                style,
            ]}
        />
    )
}

const OAuthOverlayErrorText = (
    props: React.ComponentProps<typeof Native.Text> & {},
) => {
    const { style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.Text
            {...rest}
            style={[
                styles.oAuthOverlayErrorText,
                { color: tokens.destructive },
                {},
                style,
            ]}
        />
    )
}

const OAuthOverlayHeader = (
    props: React.ComponentProps<typeof Native.View> & {},
) => {
    const { style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.View
            {...rest}
            style={[
                styles.oAuthOverlayHeader,
                {
                    backgroundColor: tokens.background,
                    borderColor: tokens.border,
                },
                { borderBottomWidth: 1 },
                style,
            ]}
        />
    )
}

const OAuthOverlayTitle = (
    props: React.ComponentProps<typeof Native.Text> & {},
) => {
    const { style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.Text
            {...rest}
            style={[
                styles.oAuthOverlayTitle,
                { color: tokens.foreground },
                {},
                style,
            ]}
        />
    )
}

const OAuthOverlayCloseButton = (
    props: React.ComponentProps<typeof Pressable> & {},
) => {
    const { style, ...rest } = props
    return (
        <Pressable
            {...rest}
            style={(state) => [
                { paddingVertical: 6, paddingHorizontal: 10 },
                typeof style === 'function' ? style(state) : style,
            ]}
        />
    )
}

const OAuthOverlayCloseText = (
    props: React.ComponentProps<typeof Native.Text> & {},
) => {
    const { style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.Text
            {...rest}
            style={[
                styles.oAuthOverlayCloseText,
                { color: tokens.foreground },
                {},
                style,
            ]}
        />
    )
}

const OAuthOverlayLoading = (
    props: React.ComponentProps<typeof Native.View> & {},
) => {
    const { style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.View
            {...rest}
            style={[
                styles.oAuthOverlayLoading,
                { backgroundColor: tokens.background },
                { flex: 1 },
                style,
            ]}
        />
    )
}

const styles = Native.StyleSheet.create({
    oAuthOverlayBackdrop: { justifyContent: 'flex-end' },
    oAuthOverlayCard: { borderRadius: nativeRadius.lg },
    oAuthOverlayErrorBanner: { padding: nativeSpace(3) },
    oAuthOverlayErrorText: { ...nativeText.sm },
    oAuthOverlayHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: nativeSpace(4),
    },
    oAuthOverlayTitle: { ...nativeText.lg, fontWeight: '600' },
    oAuthOverlayCloseText: { ...nativeText.base, fontWeight: '600' },
    oAuthOverlayLoading: { alignItems: 'center', justifyContent: 'center' },
})
