import { NativeLogicProvider } from '~/features/core/logic/native-logic-context'
import { DiagnosticLoggerService } from '@/features/error-handling/services/diagnostic-logger-service'
import { Suspense, use, useEffect, type ComponentProps } from 'react'

import {
    PrimaryAction,
    PrimaryActionText,
} from '~/features/core/ui/primary-action'
import {
    nativeSpace,
    nativeText,
    useNativeTokens,
} from '~/features/core/ui/tokens'
import * as Native from 'react-native'

import {
    ActivityIndicator,
    Animated,
    Image,
    Platform,
    Pressable,
    StyleSheet,
    View,
} from 'react-native'
import * as ExpoLinking from 'expo-linking'
import {
    getShareExtensionKey,
    ShareIntentModule,
    ShareIntentProvider,
} from 'expo-share-intent'
import * as SplashScreen from 'expo-splash-screen'
import { AppProvider, useAppContext } from '~/features/global-ui-state/ui'
import {
    setupDependenciesForInstance,
    setupDependenciesForInstanceSync,
} from '~/setup/dependencies'
import type { MobileInstanceBoot } from '~/setup/types'
import { NativeTheme } from '~/features/ui-theme/native-theme'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { useNativeLogic } from '~/features/core/logic/use-native-logic'
import { MOBILE_SHARE_INTENT_PROVIDER_OPTIONS } from '~/features/welcome/ui/mobile-share-intent'
import { WelcomeScreen } from '~/features/welcome/ui'
import {
    MobileAppLinkProvider,
    useHasResolvedInitialAppLink,
} from '~/features/welcome/ui/mobile-app-link-context'
import { NativeAppLinkService } from '~/features/welcome/services/native-app-links'
import {
    SavedPageHost,
    SavedPageRenderer,
} from '~/features/welcome/ui/components/saved-page'
import {
    MobileAppUpdateLogic,
    type MobileAppUpdateLogicDependencies,
} from '~/features/mobile-app-update/ui/mobile-app-update-logic'
import { deriveMobileAppUpdateViewState } from '~/features/mobile-app-update/ui/view-state'
import {
    useAppLifecycleSystemColorScheme,
    useExpoUpdatesSnapshot,
} from '~/features/mobile-app-update/services'
import memexLogoImage from '../assets/images/memex_logo.png'
import { LayoutLogic } from './layout-logic'
import { MobileInstanceRecovery } from './instance-recovery'

void SplashScreen.preventAutoHideAsync().catch(() => {})
const withLogger = (boot: MobileInstanceBoot) => ({
    boot,
    logger: new DiagnosticLoggerService(
        boot.status === 'ready'
            ? boot.dependencies.services.errorHandling
            : boot.services.errorHandling,
    ),
})
const syncDependencies = setupDependenciesForInstanceSync()
// Repeat launches on the hosted instance skip the Suspense round trip.
const initialInstance = syncDependencies
    ? withLogger({ status: 'ready', dependencies: syncDependencies })
    : setupDependenciesForInstance().then(withLogger)
const appLinks = new NativeAppLinkService({
    platform: Platform.OS,
    linking: ExpoLinking,
    shareIntentModule: ShareIntentModule,
    shareExtensionKey: getShareExtensionKey({ scheme: 'memex' }),
})

function AppNavigator() {
    const tokens = useNativeTokens()

    const { background, services, globalLogic, globalState } = useAppContext()
    const systemColorScheme = useAppLifecycleSystemColorScheme()
    const hasResolvedInitialAppLink = useHasResolvedInitialAppLink()
    const updates = useExpoUpdatesSnapshot()
    const { logic: mobileLayoutLogic } = useNativeLogic({
        LogicClass: LayoutLogic,
        deps: {},
    })
    const mobileShellBackground = tokens.background
    const isPresentationReady = globalState.hasLoadedStoredColorTheme
    const updateLogicDependencies: MobileAppUpdateLogicDependencies = {
        background,
        services,
        updates,
        isPresentationReady,
        mobileShellBackground,
        updateSpinnerColor: tokens.foreground,
        systemColorScheme,
        onSystemColorSchemeChanged: globalLogic.applySystemColorScheme,
    }
    const { services: updateServices, ...updateLogicProps } =
        updateLogicDependencies
    const { logic: updateLogic, state: updateState } = useNativeLogic({
        LogicClass: MobileAppUpdateLogic,
        deps: { services: updateServices },
        inputs: updateLogicProps,
    })

    const updateViewState = deriveMobileAppUpdateViewState(
        updateState,
        updateLogicDependencies,
    )
    const nativeAppUpdateStoreName =
        updateState.nativeAppUpdate?.platform === 'ios'
            ? 'App Store'
            : 'Play Store'
    const updateOverlayTitle = updateViewState.hasNativeAppUpdateAvailable
        ? 'App Update Required'
        : 'New Update Available'
    const updateOverlaySubtitle = updateViewState.hasNativeAppUpdateAvailable
        ? `Install the latest version from the ${nativeAppUpdateStoreName}`
        : 'Only needs a quick refresh'
    const updateOverlayButtonText = updateViewState.hasNativeAppUpdateAvailable
        ? updateState.openNativeStoreState === 'running'
            ? 'Opening...'
            : 'Update App'
        : updateViewState.isReloadAppButtonLoading
          ? 'Reloading...'
          : 'Reload App'
    const mobileUpdateIntroAnimationStyles =
        mobileLayoutLogic.updateIntroAnimationValues.map((animationValue) => ({
            opacity: animationValue,
            transform: [
                {
                    translateY: animationValue.interpolate({
                        inputRange: [0, 1],
                        outputRange: [18, 0],
                    }),
                },
            ],
        }))

    // Effect: native Animated intro animation of the update overlay, started and stopped with its visibility.
    useEffect(
        () =>
            mobileLayoutLogic.createUpdateIntroAnimation(
                updateViewState.shouldShowUpdateOverlay,
            ),
        [mobileLayoutLogic, updateViewState.shouldShowUpdateOverlay],
    )

    return (
        <SafeAreaProvider
            style={{ flex: 1, backgroundColor: mobileShellBackground }}
        >
            <View style={{ flex: 1, backgroundColor: mobileShellBackground }}>
                {updateViewState.isMobileShellReady &&
                hasResolvedInitialAppLink ? (
                    <WelcomeScreen
                        onInitialPresentationReady={
                            updateLogic.markInitialScreenReady
                        }
                    />
                ) : null}
                {/* Prepare the confirmation while the mobile shell initializes. */}
                <SavedPageRenderer />
                {updateViewState.shouldShowUpdateOverlay ? (
                    <MobileUpdateAvailableOverlay
                        $backgroundColor={tokens.background}
                        accessibilityViewIsModal
                    >
                        <MobileUpdateAvailablePanel>
                            <MobileUpdateAnimatedItem
                                style={mobileUpdateIntroAnimationStyles[0]}
                            >
                                <MobileUpdateMemexLogo
                                    source={memexLogoImage}
                                />
                            </MobileUpdateAnimatedItem>
                            <MobileUpdateAnimatedItem
                                style={[
                                    mobileUpdateIntroAnimationStyles[1],
                                    { marginTop: 8 },
                                ]}
                            >
                                <MobileUpdateAvailableTitle
                                    $textColor={tokens.foreground}
                                >
                                    {updateOverlayTitle}
                                </MobileUpdateAvailableTitle>
                            </MobileUpdateAnimatedItem>
                            <MobileUpdateAnimatedItem
                                style={mobileUpdateIntroAnimationStyles[2]}
                            >
                                <MobileUpdateAvailableSubtitle
                                    $textColor={tokens.mutedForeground}
                                >
                                    {updateOverlaySubtitle}
                                </MobileUpdateAvailableSubtitle>
                            </MobileUpdateAnimatedItem>
                        </MobileUpdateAvailablePanel>
                        <MobileUpdateBottomAction>
                            <MobileUpdateReloadButton
                                $backgroundColor={tokens.foreground}
                                $isDisabled={
                                    updateViewState.isReloadAppButtonLoading
                                }
                                accessibilityRole="button"
                                accessibilityState={{
                                    busy: updateViewState.isReloadAppButtonLoading,
                                    disabled:
                                        updateViewState.isReloadAppButtonLoading,
                                }}
                                disabled={
                                    updateViewState.isReloadAppButtonLoading
                                }
                                onPress={
                                    updateViewState.hasNativeAppUpdateAvailable
                                        ? updateLogic.openNativeAppUpdateStore
                                        : updateLogic.reloadFetchedUpdate
                                }
                            >
                                {updateViewState.isReloadAppButtonLoading ? (
                                    <ActivityIndicator
                                        color={tokens.background}
                                        size="small"
                                    />
                                ) : null}
                                <MobileUpdateReloadButtonText
                                    $textColor={tokens.background}
                                >
                                    {updateOverlayButtonText}
                                </MobileUpdateReloadButtonText>
                            </MobileUpdateReloadButton>
                        </MobileUpdateBottomAction>
                    </MobileUpdateAvailableOverlay>
                ) : null}
            </View>
        </SafeAreaProvider>
    )
}

const MobileUpdateAvailableOverlay = (
    props: ComponentProps<typeof Native.View> & {
        $backgroundColor: string
    },
) => {
    const { $backgroundColor: _backgroundColor, style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.View
            {...rest}
            style={[
                styles.updateOverlay,
                { backgroundColor: tokens.background },
                style,
            ]}
        />
    )
}

const MobileUpdateAvailablePanel = (
    props: ComponentProps<typeof Native.View> & {},
) => {
    const { style, ...rest } = props
    return <Native.View {...rest} style={[styles.updatePanel, style]} />
}

const MobileUpdateAnimatedItem = (
    props: ComponentProps<typeof Animated.View> & {},
) => {
    const { style, ...rest } = props
    return <Animated.View {...rest} style={[styles.itemsCenter, style]} />
}

const MobileUpdateMemexLogo = (props: ComponentProps<typeof Image> & {}) => {
    const { style, ...rest } = props
    return <Image {...rest} style={[styles.updateLogo, style]} />
}

const MobileUpdateBottomAction = (
    props: ComponentProps<typeof Native.View> & {},
) => {
    const { style, ...rest } = props
    return <Native.View {...rest} style={[styles.updateBottomAction, style]} />
}

const MobileUpdateAvailableTitle = (
    props: ComponentProps<typeof Native.Text> & {
        $textColor: string
    },
) => {
    const { $textColor: _textColor, style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.Text
            {...rest}
            style={[styles.updateTitle, { color: tokens.foreground }, style]}
        />
    )
}

const MobileUpdateAvailableSubtitle = (
    props: ComponentProps<typeof Native.Text> & { $textColor: string },
) => {
    const { $textColor: _textColor, style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.Text
            {...rest}
            style={[
                styles.updateSubtitle,
                { color: tokens.mutedForeground },
                style,
            ]}
        />
    )
}

const MobileUpdateReloadButton = (
    props: ComponentProps<typeof PrimaryAction> & {
        $backgroundColor: string
        $isDisabled: boolean
    },
) => {
    const {
        $backgroundColor: _backgroundColor,
        $isDisabled: _isDisabled,
        style,
        ...rest
    } = props
    return (
        <PrimaryAction
            {...rest}
            style={(state) => [
                styles.updateReloadButton,
                { opacity: props.$isDisabled ? 0.7 : 1 },
                typeof style === 'function' ? style(state) : style,
            ]}
        />
    )
}

const MobileUpdateReloadButtonText = (
    props: ComponentProps<typeof PrimaryActionText> & {
        $textColor: string
    },
) => {
    const { $textColor: _textColor, style, ...rest } = props
    return (
        <PrimaryActionText
            {...rest}
            style={[styles.updateReloadButtonText, style]}
        />
    )
}

const styles = StyleSheet.create({
    updateOverlay: {
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 120,
        alignItems: 'center',
        justifyContent: 'center',
        padding: nativeSpace(6),
    },
    updatePanel: {
        alignItems: 'center',
        width: '100%',
        maxWidth: 380,
        gap: 14,
    },
    itemsCenter: { alignItems: 'center' },
    updateLogo: { width: 47, height: 54 },
    updateBottomAction: {
        position: 'absolute',
        right: nativeSpace(6),
        bottom: nativeSpace(10),
        left: nativeSpace(6),
        alignItems: 'center',
    },
    updateTitle: { ...nativeText['3xl'] },
    updateSubtitle: { ...nativeText.lg, textAlign: 'center' },
    updateReloadButton: {
        width: '100%',
        maxWidth: 380,
        minHeight: 52,
        gap: 8,
        paddingHorizontal: 18,
    },
    updateReloadButtonText: { ...nativeText.base },
})

function MobileInstanceApp() {
    const { boot, logger } =
        initialInstance instanceof Promise
            ? use(initialInstance)
            : initialInstance
    if (boot.status === 'failed') {
        return <MobileInstanceRecovery failure={boot} logger={logger} />
    }
    const { dependencies } = boot
    return (
        <NativeLogicProvider logger={logger}>
            <ShareIntentProvider options={MOBILE_SHARE_INTENT_PROVIDER_OPTIONS}>
                <AppProvider dependencies={dependencies}>
                    <MobileAppLinkProvider
                        appLinks={appLinks}
                        errorHandling={dependencies.services.errorHandling}
                    >
                        <NativeTheme>
                            <SavedPageHost>
                                <AppNavigator />
                            </SavedPageHost>
                        </NativeTheme>
                    </MobileAppLinkProvider>
                </AppProvider>
            </ShareIntentProvider>
        </NativeLogicProvider>
    )
}

export default function App() {
    return (
        <Suspense fallback={null}>
            <MobileInstanceApp />
        </Suspense>
    )
}
