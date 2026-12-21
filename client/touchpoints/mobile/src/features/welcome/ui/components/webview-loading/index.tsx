import {
    nativeRadius,
    nativeText,
    useNativeTokens,
} from '~/features/core/ui/tokens'
import * as Native from 'react-native'
import type * as React from 'react'
import { useNativeLogic } from '~/features/core/logic/use-native-logic'
import { Animated, Pressable } from 'react-native'
import { WebViewLoadingIndicatorLogic } from './web-view-loading-indicator-logic'
import { MobileAlertIcon, MobileCheckIcon } from '../mobile-icons'

type SavePageLoadingState = 'saving' | 'saved'

type WebViewLoadingOverlayProps = {
    backgroundColor: string
    savePageState?: SavePageLoadingState
    savePageErrorMessage?: string
    /** Title above `savePageErrorMessage`; defaults to the save failure title. */
    errorTitle?: string
    foregroundColor?: string
    foregroundMutedColor?: string
    secondaryBorderColor?: string
    onGoBack?: () => void
}

export function WebViewLoadingOverlay({
    backgroundColor,
    savePageState,
    savePageErrorMessage,
    errorTitle,
    foregroundColor,
    foregroundMutedColor,
    secondaryBorderColor,
    onGoBack,
}: WebViewLoadingOverlayProps) {
    const tokens = useNativeTokens()

    const { state } = useNativeLogic({
        LogicClass: WebViewLoadingIndicatorLogic,
        deps: {},
    })
    const { indicatorStyle } = state
    const isSaved = savePageState === 'saved'
    const hasSaveError = savePageErrorMessage != null
    const shouldBlockTouches = savePageState != null || hasSaveError
    const iconForegroundColor = tokens.primaryForeground

    return (
        <WebViewLoadingContainer
            $backgroundColor={backgroundColor}
            pointerEvents={shouldBlockTouches ? 'auto' : 'none'}
        >
            <IndicatorSlot>
                {isSaved || hasSaveError ? (
                    <SaveCompleteIconFrame $hasError={hasSaveError}>
                        {hasSaveError ? (
                            <MobileAlertIcon
                                size={18}
                                color={iconForegroundColor}
                            />
                        ) : (
                            <MobileCheckIcon
                                size={18}
                                color={iconForegroundColor}
                            />
                        )}
                    </SaveCompleteIconFrame>
                ) : (
                    <NativeLoadingIndicator style={indicatorStyle} />
                )}
            </IndicatorSlot>
            {savePageState || hasSaveError ? (
                <SavePageStatusStack
                    pointerEvents={isSaved || hasSaveError ? 'auto' : 'none'}
                >
                    <SavePageStatusText
                        $textColor={foregroundColor ?? tokens.foreground}
                    >
                        {hasSaveError
                            ? (errorTitle ?? 'Saving failed')
                            : isSaved
                              ? 'Saved!'
                              : 'Saving...'}
                    </SavePageStatusText>
                    {hasSaveError ? (
                        <SavePageErrorText
                            $textColor={
                                foregroundMutedColor ?? tokens.mutedForeground
                            }
                        >
                            {savePageErrorMessage}
                        </SavePageErrorText>
                    ) : null}
                    {isSaved || hasSaveError ? (
                        <SavePageActionStack>
                            {isSaved ? (
                                <RedirectingButton
                                    disabled
                                    $borderColor={
                                        secondaryBorderColor ?? tokens.border
                                    }
                                    accessibilityRole="button"
                                    accessibilityState={{
                                        busy: true,
                                        disabled: true,
                                    }}
                                >
                                    <ButtonLoadingIndicator
                                        style={indicatorStyle}
                                    />
                                    <RedirectingButtonText
                                        $textColor={
                                            foregroundColor ?? tokens.foreground
                                        }
                                    >
                                        Redirecting...
                                    </RedirectingButtonText>
                                </RedirectingButton>
                            ) : null}
                            {isSaved || hasSaveError ? (
                                <GoBackButton
                                    accessibilityRole="button"
                                    accessibilityLabel={
                                        isSaved ? 'Go to dashboard' : 'Go back'
                                    }
                                    onPress={onGoBack}
                                >
                                    <GoBackButtonText
                                        $textColor={
                                            foregroundMutedColor ??
                                            tokens.mutedForeground
                                        }
                                    >
                                        {isSaved
                                            ? 'Go to dashboard'
                                            : 'Go back'}
                                    </GoBackButtonText>
                                </GoBackButton>
                            ) : null}
                        </SavePageActionStack>
                    ) : null}
                </SavePageStatusStack>
            ) : null}
        </WebViewLoadingContainer>
    )
}

const WebViewLoadingContainer = (
    props: React.ComponentProps<typeof Native.View> & {
        $backgroundColor: string
    },
) => {
    const { $backgroundColor: _backgroundColor, style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.View
            {...rest}
            style={[
                styles.webViewLoadingContainer,
                { backgroundColor: tokens.background },
                { top: 0, right: 0, bottom: 0, left: 0, zIndex: 100 },
                style,
            ]}
        />
    )
}

const IndicatorSlot = (
    props: React.ComponentProps<typeof Native.View> & {},
) => {
    const { style, ...rest } = props
    return (
        <Native.View
            {...rest}
            style={[styles.indicatorSlot, { width: 40, height: 40 }, style]}
        />
    )
}

const NativeLoadingIndicator = (
    props: React.ComponentProps<typeof Animated.View> & {},
) => {
    const { style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Animated.View
            {...rest}
            style={[
                styles.nativeLoadingIndicator,
                { borderColor: tokens.success },
                { width: 40, height: 40, borderWidth: 4 },
                style,
            ]}
        />
    )
}

const SaveCompleteIconFrame = (
    props: React.ComponentProps<typeof Native.View> & { $hasError?: boolean },
) => {
    const { $hasError: _hasError, style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.View
            {...rest}
            style={[
                styles.saveCompleteIconFrame,
                { backgroundColor: tokens.primary },
                { width: 40, height: 40 },
                style,
            ]}
        />
    )
}

const SavePageStatusStack = (
    props: React.ComponentProps<typeof Native.View> & {},
) => {
    const { style, ...rest } = props
    return (
        <Native.View
            {...rest}
            style={[
                styles.savePageStatusStack,
                { left: 24, right: 24, marginTop: 34 },
                style,
            ]}
        />
    )
}

const SavePageStatusText = (
    props: React.ComponentProps<typeof Native.Text> & { $textColor: string },
) => {
    const { $textColor: _textColor, style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.Text
            {...rest}
            style={[
                styles.savePageStatusText,
                { color: tokens.foreground },
                {},
                style,
            ]}
        />
    )
}

const SavePageErrorText = (
    props: React.ComponentProps<typeof Native.Text> & { $textColor: string },
) => {
    const { $textColor: _textColor, style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.Text
            {...rest}
            style={[
                styles.savePageErrorText,
                { color: tokens.foreground },
                { width: '100%', maxWidth: 320, marginTop: 10 },
                style,
            ]}
        />
    )
}

const SavePageActionStack = (
    props: React.ComponentProps<typeof Native.View> & {},
) => {
    const { style, ...rest } = props
    return (
        <Native.View
            {...rest}
            style={[
                { width: '100%', maxWidth: 280, marginTop: 22, gap: 10 },
                style,
            ]}
        />
    )
}

const RedirectingButton = (
    props: React.ComponentProps<typeof Pressable> & { $borderColor: string },
) => {
    const { $borderColor: _borderColor, style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Pressable
            {...rest}
            style={(state) => [
                styles.redirectingButton,
                { borderColor: tokens.border },
                {
                    minHeight: 48,
                    gap: 9,
                    paddingHorizontal: 18,
                    borderWidth: 1,
                },
                typeof style === 'function' ? style(state) : style,
            ]}
        />
    )
}

const ButtonLoadingIndicator = (
    props: React.ComponentProps<typeof Animated.View> & {},
) => {
    const { style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Animated.View
            {...rest}
            style={[
                styles.buttonLoadingIndicator,
                { borderColor: tokens.success },
                { width: 16, height: 16, borderWidth: 2 },
                style,
            ]}
        />
    )
}

const RedirectingButtonText = (
    props: React.ComponentProps<typeof Native.Text> & { $textColor: string },
) => {
    const { $textColor: _textColor, style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.Text
            {...rest}
            style={[
                styles.redirectingButtonText,
                { color: tokens.primaryForeground },
                {},
                style,
            ]}
        />
    )
}

const GoBackButton = (props: React.ComponentProps<typeof Pressable> & {}) => {
    const { style, ...rest } = props
    return (
        <Pressable
            {...rest}
            style={(state) => [
                styles.goBackButton,
                { minHeight: 44, paddingHorizontal: 18 },
                typeof style === 'function' ? style(state) : style,
            ]}
        />
    )
}

const GoBackButtonText = (
    props: React.ComponentProps<typeof Native.Text> & { $textColor: string },
) => {
    const { $textColor: _textColor, style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.Text
            {...rest}
            style={[
                styles.goBackButtonText,
                { color: tokens.primaryForeground },
                {},
                style,
            ]}
        />
    )
}

const styles = Native.StyleSheet.create({
    webViewLoadingContainer: {
        position: 'absolute',
        alignItems: 'center',
        justifyContent: 'center',
    },
    indicatorSlot: { alignItems: 'center', justifyContent: 'center' },
    nativeLoadingIndicator: { borderRadius: nativeRadius.lg },
    saveCompleteIconFrame: {
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: nativeRadius.lg,
    },
    savePageStatusStack: { position: 'absolute', alignItems: 'center' },
    savePageStatusText: {
        ...nativeText.lg,
        fontWeight: '700',
        textAlign: 'center',
    },
    savePageErrorText: { ...nativeText.sm, textAlign: 'center' },
    redirectingButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: nativeRadius.lg,
    },
    buttonLoadingIndicator: { borderRadius: nativeRadius.lg },
    redirectingButtonText: {
        ...nativeText.base,
        fontWeight: '700',
        textAlign: 'center',
    },
    goBackButton: {
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: nativeRadius.lg,
    },
    goBackButtonText: {
        ...nativeText.base,
        fontWeight: '700',
        textAlign: 'center',
    },
})
