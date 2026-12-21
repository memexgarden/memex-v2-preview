import {
    PrimaryAction,
    PrimaryActionText,
} from '~/features/core/ui/primary-action'
import {
    nativeRadius,
    nativeSpace,
    nativeText,
    useNativeTokens,
} from '~/features/core/ui/tokens'
import * as Native from 'react-native'
import type * as React from 'react'
import { Pressable } from 'react-native'
import { MobileAlertIcon, MobileCheckIcon } from '../mobile-icons'

type SaveFailureState = {
    errorMessage: string
}

type SaveUrlSentPillState = {
    id: string
    url: string
}

type SaveFeedbackColors = {
    shellBackground: string
    foreground: string
    foregroundMuted: string
    buttonBackground: string
    buttonText: string
    errorBackground: string
    secondaryBorder: string
    iconBackground: string
}

type SaveFeedbackProps = {
    failureState: SaveFailureState | null
    sentPillState: SaveUrlSentPillState | null
    isOutOfCreditsFailure: boolean
    colors: SaveFeedbackColors
    onTopUpCredits: () => void
    onRetry: () => void
    onReturnToDashboard: () => void
    onOpenSupport: () => void
}

export function SaveFeedback({
    failureState,
    sentPillState,
    isOutOfCreditsFailure,
    colors,
    onTopUpCredits,
    onRetry,
    onReturnToDashboard,
    onOpenSupport,
}: SaveFeedbackProps) {
    const tokens = useNativeTokens()

    return (
        <>
            {failureState ? (
                <SaveFailureOverlay $backgroundColor={colors.shellBackground}>
                    <SaveFailurePanel>
                        <SaveFailureIconFrame
                            $backgroundColor={colors.iconBackground}
                        >
                            <MobileAlertIcon
                                size={24}
                                color={colors.buttonText}
                            />
                        </SaveFailureIconFrame>
                        <SaveFailureTitle
                            $isProminent={isOutOfCreditsFailure}
                            $textColor={colors.foreground}
                        >
                            {isOutOfCreditsFailure
                                ? "You're out of credits"
                                : 'Saving content failed'}
                        </SaveFailureTitle>
                        {isOutOfCreditsFailure ? null : (
                            <>
                                <SaveFailureSubtitle
                                    $textColor={colors.foregroundMuted}
                                >
                                    Try again or reach out to support if the
                                    problem persists. Error is logged and we'll
                                    look into it regardless.
                                </SaveFailureSubtitle>
                                <SaveFailureErrorText
                                    numberOfLines={4}
                                    $textColor={colors.foreground}
                                    $backgroundColor={colors.errorBackground}
                                >
                                    {failureState.errorMessage}
                                </SaveFailureErrorText>
                            </>
                        )}
                        <SaveFailureButtonRow
                            $hasExtraTopSpacing={isOutOfCreditsFailure}
                        >
                            <SaveFailurePrimaryButton
                                $isRounded={isOutOfCreditsFailure}
                                $backgroundColor={colors.buttonBackground}
                                accessibilityRole="button"
                                accessibilityLabel={
                                    isOutOfCreditsFailure
                                        ? 'Add credits'
                                        : 'Try saving content again'
                                }
                                onPress={
                                    isOutOfCreditsFailure
                                        ? onTopUpCredits
                                        : onRetry
                                }
                            >
                                <SaveFailurePrimaryButtonText
                                    $textColor={colors.buttonText}
                                >
                                    {isOutOfCreditsFailure
                                        ? 'Top up!'
                                        : 'Try again'}
                                </SaveFailurePrimaryButtonText>
                            </SaveFailurePrimaryButton>
                            {isOutOfCreditsFailure ? null : (
                                <>
                                    <SaveFailureSecondaryButton
                                        $borderColor={colors.secondaryBorder}
                                        accessibilityRole="button"
                                        accessibilityLabel="Return to dashboard"
                                        onPress={onReturnToDashboard}
                                    >
                                        <SaveFailureSecondaryButtonText
                                            $textColor={colors.foreground}
                                        >
                                            Return to dashboard
                                        </SaveFailureSecondaryButtonText>
                                    </SaveFailureSecondaryButton>
                                    <SaveFailureSecondaryButton
                                        $borderColor={colors.secondaryBorder}
                                        accessibilityRole="button"
                                        accessibilityLabel="Reach out to support"
                                        onPress={onOpenSupport}
                                    >
                                        <SaveFailureSecondaryButtonText
                                            $textColor={colors.foreground}
                                        >
                                            Reach out to support
                                        </SaveFailureSecondaryButtonText>
                                    </SaveFailureSecondaryButton>
                                </>
                            )}
                        </SaveFailureButtonRow>
                    </SaveFailurePanel>
                </SaveFailureOverlay>
            ) : null}
            {sentPillState && !failureState ? (
                <SaveUrlSentPill
                    pointerEvents="none"
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                >
                    <MobileCheckIcon size={13} color={tokens.background} />
                    <SaveUrlSentPillText>Saved!</SaveUrlSentPillText>
                </SaveUrlSentPill>
            ) : null}
        </>
    )
}

const SaveFailureOverlay = (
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
                styles.saveFailureOverlay,
                { backgroundColor: tokens.background },
                { top: 0, right: 0, bottom: 0, left: 0 },
                style,
            ]}
        />
    )
}

const SaveFailurePanel = (
    props: React.ComponentProps<typeof Native.View> & {},
) => {
    const { style, ...rest } = props
    return (
        <Native.View
            {...rest}
            style={[
                styles.saveFailurePanel,
                { width: '100%', maxWidth: 380, gap: 14 },
                style,
            ]}
        />
    )
}

const SaveFailureIconFrame = (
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
                styles.saveFailureIconFrame,
                { backgroundColor: tokens.primary },
                { width: 56, height: 56 },
                style,
            ]}
        />
    )
}

const SaveFailureTitle = (
    props: React.ComponentProps<typeof Native.Text> & {
        $isProminent?: boolean
        $textColor: string
    },
) => {
    const {
        $isProminent: _isProminent,
        $textColor: _textColor,
        style,
        ...rest
    } = props
    const tokens = useNativeTokens()
    return (
        <Native.Text
            {...rest}
            style={[
                styles.saveFailureTitle,
                { color: tokens.foreground },
                {},
                style,
            ]}
        />
    )
}

const SaveFailureSubtitle = (
    props: React.ComponentProps<typeof Native.Text> & { $textColor: string },
) => {
    const { $textColor: _textColor, style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.Text
            {...rest}
            style={[
                styles.saveFailureSubtitle,
                { color: tokens.mutedForeground },
                {},
                style,
            ]}
        />
    )
}

const SaveFailureErrorText = (
    props: React.ComponentProps<typeof Native.Text> & {
        $textColor: string
        $backgroundColor: string
    },
) => {
    const {
        $textColor: _textColor,
        $backgroundColor: _backgroundColor,
        style,
        ...rest
    } = props
    const tokens = useNativeTokens()
    return (
        <Native.Text
            {...rest}
            style={[
                styles.saveFailureErrorText,
                {
                    color: tokens.foreground,
                    backgroundColor: tokens.background,
                },
                { width: '100%', padding: 12 },
                style,
            ]}
        />
    )
}

const SaveFailureButtonRow = (
    props: React.ComponentProps<typeof Native.View> & {
        $hasExtraTopSpacing?: boolean
    },
) => {
    const { $hasExtraTopSpacing: _hasExtraTopSpacing, style, ...rest } = props
    return (
        <Native.View
            {...rest}
            style={[
                {
                    width: '100%',
                    marginTop: props.$hasExtraTopSpacing ? 10 : 0,
                    gap: 10,
                },
                style,
            ]}
        />
    )
}

const SaveFailurePrimaryButton = (
    props: React.ComponentProps<typeof PrimaryAction> & {
        $isRounded?: boolean
        $backgroundColor: string
    },
) => {
    const {
        $isRounded: _isRounded,
        $backgroundColor: _backgroundColor,
        style,
        ...rest
    } = props
    const tokens = useNativeTokens()
    return (
        <PrimaryAction
            {...rest}
            style={(state) => [
                styles.saveFailurePrimaryButton,
                { backgroundColor: tokens.primary },
                { minHeight: 48, paddingHorizontal: 18 },
                typeof style === 'function' ? style(state) : style,
            ]}
        />
    )
}

const SaveFailurePrimaryButtonText = (
    props: React.ComponentProps<typeof PrimaryActionText> & {
        $textColor: string
    },
) => {
    const { $textColor: _textColor, style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <PrimaryActionText
            {...rest}
            style={[
                styles.saveFailurePrimaryButtonText,
                { color: tokens.primaryForeground },
                {},
                style,
            ]}
        />
    )
}

const SaveFailureSecondaryButton = (
    props: React.ComponentProps<typeof Pressable> & {
        $borderColor: string
    },
) => {
    const { $borderColor: _borderColor, style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Pressable
            {...rest}
            style={(state) => [
                styles.saveFailureSecondaryButton,
                { borderColor: tokens.border },
                { minHeight: 48, paddingHorizontal: 18, borderWidth: 1 },
                typeof style === 'function' ? style(state) : style,
            ]}
        />
    )
}

const SaveFailureSecondaryButtonText = (
    props: React.ComponentProps<typeof Native.Text> & { $textColor: string },
) => {
    const { $textColor: _textColor, style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.Text
            {...rest}
            style={[
                styles.saveFailureSecondaryButtonText,
                { color: tokens.primaryForeground },
                {},
                style,
            ]}
        />
    )
}

const SaveUrlSentPill = (
    props: React.ComponentProps<typeof Native.View> & {},
) => {
    const { style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.View
            {...rest}
            style={[
                styles.saveUrlSentPill,
                { backgroundColor: tokens.primary },
                {
                    top: 74,
                    alignSelf: 'center',
                    minHeight: 34,
                    gap: 7,
                    paddingVertical: 7,
                    paddingHorizontal: 13,
                    zIndex: 1000,
                },
                style,
            ]}
        />
    )
}

const SaveUrlSentPillText = (
    props: React.ComponentProps<typeof Native.Text> & {},
) => {
    const { style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.Text
            {...rest}
            style={[
                styles.saveUrlSentPillText,
                { color: tokens.primaryForeground },
                {},
                style,
            ]}
        />
    )
}

const styles = Native.StyleSheet.create({
    saveFailureOverlay: {
        position: 'absolute',
        alignItems: 'center',
        justifyContent: 'center',
        padding: nativeSpace(6),
    },
    saveFailurePanel: { alignItems: 'center' },
    saveFailureIconFrame: {
        borderRadius: nativeRadius.lg,
        alignItems: 'center',
        justifyContent: 'center',
    },
    saveFailureTitle: {
        ...nativeText['3xl'],
        fontWeight: '700',
        textAlign: 'center',
    },
    saveFailureSubtitle: { ...nativeText.sm, textAlign: 'center' },
    saveFailureErrorText: {
        ...nativeText.sm,
        borderRadius: nativeRadius.lg,
        textAlign: 'center',
    },
    saveFailurePrimaryButton: {
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: nativeRadius.lg,
    },
    saveFailurePrimaryButtonText: { ...nativeText.base, fontWeight: '700' },
    saveFailureSecondaryButton: {
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: nativeRadius.lg,
    },
    saveFailureSecondaryButtonText: { ...nativeText.base, fontWeight: '700' },
    saveUrlSentPill: {
        position: 'absolute',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: nativeRadius.lg,
    },
    saveUrlSentPillText: { ...nativeText.sm, fontWeight: '700' },
})
