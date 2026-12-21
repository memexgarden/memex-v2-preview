import {
    nativeRadius,
    nativeSpace,
    nativeText,
    useNativeTokens,
} from '~/features/core/ui/tokens'
import * as Native from 'react-native'
import type * as React from 'react'
import { ActivityIndicator, Pressable } from 'react-native'
import {
    SecondaryAction,
    SecondaryActionText,
} from '~/features/core/ui/primary-action'
import { MobileOpenIcon } from '../mobile-icons'

type FailedPageOpenTarget = {
    label: string
}

type WebViewFailureProps = {
    description?: string
    openTarget: FailedPageOpenTarget
    onOpenInBrowser: () => void
    /** Set while a self-hosted instance fails to load: the way back to the default deployment. */
    defaultInstance?: {
        host: string
        isSwitching: boolean
        error: string | null
        onUse: () => void
    }
}

export function WebViewFailure({
    description,
    openTarget,
    onOpenInBrowser,
    defaultInstance,
}: WebViewFailureProps) {
    const tokens = useNativeTokens()

    return (
        <WebViewFailureOverlay>
            <WebViewFailurePanel>
                <WebViewFailureTitle>Site failed to load</WebViewFailureTitle>
                <WebViewFailureMessage numberOfLines={3}>
                    {description}
                </WebViewFailureMessage>
                <OpenInBrowserButton
                    accessibilityRole="button"
                    accessibilityLabel={`Open on ${openTarget.label}`}
                    onPress={onOpenInBrowser}
                >
                    <OpenInBrowserButtonIconFrame>
                        <MobileOpenIcon size={15} color={tokens.background} />
                    </OpenInBrowserButtonIconFrame>
                    <OpenInBrowserButtonText>
                        Open on {openTarget.label}
                    </OpenInBrowserButtonText>
                </OpenInBrowserButton>
                {defaultInstance ? (
                    <SecondaryAction
                        accessibilityRole="button"
                        accessibilityState={{
                            busy: defaultInstance.isSwitching,
                            disabled: defaultInstance.isSwitching,
                        }}
                        disabled={defaultInstance.isSwitching}
                        onPress={defaultInstance.onUse}
                        style={{
                            opacity: defaultInstance.isSwitching ? 0.7 : 1,
                        }}
                    >
                        {defaultInstance.isSwitching ? (
                            <ActivityIndicator
                                color={tokens.foreground}
                                size="small"
                            />
                        ) : null}
                        <SecondaryActionText>
                            {defaultInstance.isSwitching
                                ? `Switching to ${defaultInstance.host}...`
                                : `Use ${defaultInstance.host}`}
                        </SecondaryActionText>
                    </SecondaryAction>
                ) : null}
                {defaultInstance?.error ? (
                    <WebViewFailureMessage
                        accessibilityRole="alert"
                        style={{ color: tokens.destructiveForeground }}
                    >
                        {defaultInstance.error}
                    </WebViewFailureMessage>
                ) : null}
            </WebViewFailurePanel>
        </WebViewFailureOverlay>
    )
}

const WebViewFailureOverlay = (
    props: React.ComponentProps<typeof Native.View> & {},
) => {
    const { style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.View
            {...rest}
            style={[
                styles.webViewFailureOverlay,
                { backgroundColor: tokens.background },
                { top: 0, right: 0, bottom: 0, left: 0 },
                style,
            ]}
        />
    )
}

const WebViewFailurePanel = (
    props: React.ComponentProps<typeof Native.View> & {},
) => {
    const { style, ...rest } = props
    return (
        <Native.View
            {...rest}
            style={[
                styles.webViewFailurePanel,
                { width: '100%', maxWidth: 360, gap: 12 },
                style,
            ]}
        />
    )
}

const WebViewFailureTitle = (
    props: React.ComponentProps<typeof Native.Text> & {},
) => {
    const { style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.Text
            {...rest}
            style={[
                styles.webViewFailureTitle,
                { color: tokens.foreground },
                {},
                style,
            ]}
        />
    )
}

const WebViewFailureMessage = (
    props: React.ComponentProps<typeof Native.Text> & {},
) => {
    const { style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.Text
            {...rest}
            style={[
                styles.webViewFailureMessage,
                { color: tokens.foreground },
                {},
                style,
            ]}
        />
    )
}

const OpenInBrowserButton = (
    props: React.ComponentProps<typeof Pressable> & {},
) => {
    const { style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Pressable
            {...rest}
            style={(state) => [
                styles.openInBrowserButton,
                { backgroundColor: tokens.primary },
                {
                    minHeight: 44,
                    gap: 8,
                    paddingVertical: 10,
                    paddingHorizontal: 18,
                },
                typeof style === 'function' ? style(state) : style,
            ]}
        />
    )
}

const OpenInBrowserButtonIconFrame = (
    props: React.ComponentProps<typeof Native.View> & {},
) => {
    const { style, ...rest } = props
    return (
        <Native.View
            {...rest}
            style={[
                styles.openInBrowserButtonIconFrame,
                { width: 18, height: 18 },
                style,
            ]}
        />
    )
}

const OpenInBrowserButtonText = (
    props: React.ComponentProps<typeof Native.Text> & {},
) => {
    const { style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.Text
            {...rest}
            style={[
                styles.openInBrowserButtonText,
                { color: tokens.primaryForeground },
                {},
                style,
            ]}
        />
    )
}

const styles = Native.StyleSheet.create({
    webViewFailureOverlay: {
        position: 'absolute',
        alignItems: 'center',
        justifyContent: 'center',
        padding: nativeSpace(6),
    },
    webViewFailurePanel: { alignItems: 'center' },
    webViewFailureTitle: {
        ...nativeText.lg,
        fontWeight: '600',
        textAlign: 'center',
    },
    webViewFailureMessage: { ...nativeText.sm, textAlign: 'center' },
    openInBrowserButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: nativeRadius.lg,
    },
    openInBrowserButtonIconFrame: {
        alignItems: 'center',
        justifyContent: 'center',
    },
    openInBrowserButtonText: { ...nativeText.base, fontWeight: '700' },
})
