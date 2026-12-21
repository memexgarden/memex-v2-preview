import {
    ActivityIndicator,
    StyleSheet,
    Text,
    useColorScheme,
    View,
} from 'react-native'
import { NativeLogicProvider } from '~/features/core/logic/native-logic-context'
import { useNativeLogic } from '~/features/core/logic/use-native-logic'
import {
    PrimaryAction,
    PrimaryActionText,
    SecondaryAction,
    SecondaryActionText,
} from '~/features/core/ui/primary-action'
import {
    NativeTokensContext,
    nativeSpace,
    nativeText,
    nativeTokensByColorTheme,
    useNativeTokens,
} from '~/features/core/ui/tokens'
import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { MobileInstanceBootFailure } from '~/setup/types'
import {
    InstanceRecoveryLogic,
    formatMobileInstanceHost,
    resolveMobileInstanceRecoveryColorTheme,
} from './instance-recovery-logic'

export function MobileInstanceRecovery({
    failure,
    logger,
}: {
    failure: MobileInstanceBootFailure
    logger: LoggerServiceInterface
}) {
    const colorTheme = resolveMobileInstanceRecoveryColorTheme(
        failure,
        useColorScheme(),
    )
    return (
        <NativeLogicProvider logger={logger}>
            <NativeTokensContext value={nativeTokensByColorTheme[colorTheme]}>
                <MobileInstanceRecoveryScreen failure={failure} />
            </NativeTokensContext>
        </NativeLogicProvider>
    )
}

function MobileInstanceRecoveryScreen({
    failure,
}: {
    failure: MobileInstanceBootFailure
}) {
    const tokens = useNativeTokens()
    const { logic, state } = useNativeLogic({
        LogicClass: InstanceRecoveryLogic,
        deps: { failure },
    })
    const { defaultOrigin, selectedOrigin } = failure.instance
    const defaultHost = formatMobileInstanceHost(defaultOrigin)
    const isRetrying = state.retryState === 'running'
    const isUsingDefault = state.returnToDefaultInstanceState === 'running'
    const isBusy = isRetrying || isUsingDefault
    const actionError = state.retryError ?? state.returnToDefaultInstanceError

    return (
        <View style={[styles.screen, { backgroundColor: tokens.background }]}>
            <View style={styles.panel}>
                <Text style={[styles.title, { color: tokens.foreground }]}>
                    {selectedOrigin
                        ? "Can't reach your Memex server"
                        : 'Memex could not start'}
                </Text>
                {selectedOrigin ? (
                    <Text style={[styles.host, { color: tokens.foreground }]}>
                        {selectedOrigin}
                    </Text>
                ) : null}
                <Text
                    style={[styles.message, { color: tokens.mutedForeground }]}
                    numberOfLines={4}
                >
                    {failure.errorMessage}
                </Text>
                <View style={styles.actions}>
                    <PrimaryAction
                        accessibilityRole="button"
                        accessibilityState={{
                            busy: isRetrying,
                            disabled: isBusy,
                        }}
                        disabled={isBusy}
                        onPress={logic.retry}
                        style={{ opacity: isBusy ? 0.7 : 1 }}
                    >
                        {isRetrying ? (
                            <ActivityIndicator
                                color={tokens.primaryForeground}
                                size="small"
                            />
                        ) : null}
                        <PrimaryActionText>
                            {isRetrying ? 'Retrying...' : 'Retry'}
                        </PrimaryActionText>
                    </PrimaryAction>
                    {selectedOrigin ? (
                        <SecondaryAction
                            accessibilityRole="button"
                            accessibilityState={{
                                busy: isUsingDefault,
                                disabled: isBusy,
                            }}
                            disabled={isBusy}
                            onPress={logic.returnToDefaultInstance}
                            style={{ opacity: isBusy ? 0.7 : 1 }}
                        >
                            {isUsingDefault ? (
                                <ActivityIndicator
                                    color={tokens.foreground}
                                    size="small"
                                />
                            ) : null}
                            <SecondaryActionText>
                                {isUsingDefault
                                    ? `Switching to ${defaultHost}...`
                                    : `Use ${defaultHost}`}
                            </SecondaryActionText>
                        </SecondaryAction>
                    ) : null}
                    {actionError ? (
                        <Text
                            accessibilityRole="alert"
                            style={[
                                styles.message,
                                { color: tokens.destructiveForeground },
                            ]}
                        >
                            {actionError}
                        </Text>
                    ) : null}
                </View>
            </View>
        </View>
    )
}

const styles = StyleSheet.create({
    screen: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        padding: nativeSpace(6),
    },
    panel: {
        width: '100%',
        maxWidth: 380,
        alignItems: 'center',
        gap: nativeSpace(3),
    },
    title: { ...nativeText.lg, fontWeight: '600', textAlign: 'center' },
    host: { ...nativeText.base, fontWeight: '600', textAlign: 'center' },
    message: { ...nativeText.sm, textAlign: 'center' },
    actions: {
        width: '100%',
        marginTop: nativeSpace(2),
        gap: nativeSpace(2),
    },
})
