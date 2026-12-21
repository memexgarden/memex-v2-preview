import {
    createContext,
    useContext,
    useEffect,
    useId,
    useLayoutEffect,
    useRef,
    type ComponentProps,
    type PropsWithChildren,
} from 'react'
import { useNativeTokens } from '~/features/core/ui/tokens'

import { KeyboardAvoidingView, Platform } from 'react-native'
import { WebView } from 'react-native-webview'
import { MOBILE_SAVED_PAGE_PATH } from '@app/common/features/mobile-saved-page/bridge-protocol'
import { SafeAreaView } from 'react-native-safe-area-context'
import {
    useNativeLogic,
    useNativeLogicValue,
} from '~/features/core/logic/use-native-logic'
import { useAppContext } from '~/features/global-ui-state'
import { MOBILE_WEBVIEW_ORIGIN_WHITELIST } from '../../mobile-webview-bridge'
import {
    SavedPageHostLogic,
    type SavedPagePresentation,
} from './saved-page-host-logic'
import { SavedPageRendererLogic } from './saved-page-renderer-logic'

const SavedPageHostContext = createContext<SavedPageHostLogic | null>(null)
const emptySaveQueue: SavedPagePresentation['saveQueue'] = {
    items: [],
    error: null,
}

export function SavedPageHost({ children }: PropsWithChildren) {
    const { logic } = useNativeLogic({
        LogicClass: SavedPageHostLogic,
        deps: {},
    })
    return (
        <SavedPageHostContext.Provider value={logic}>
            {children}
        </SavedPageHostContext.Provider>
    )
}

function useSavedPageHostLogic() {
    const logic = useContext(SavedPageHostContext)
    if (!logic) throw new Error('The saved screen requires its root host.')
    return logic
}

export function SavedPage(props: SavedPagePresentation) {
    const { remoteInterface: actions } = useSavedPageHostLogic()
    const owner = useId()
    // Effect: publish the current share controls to the root native presentation slot.
    useLayoutEffect(() => {
        actions.present(owner, props)
    }, [actions, owner, props])
    // Effect: release this screen's native presentation slot on unmount.
    useLayoutEffect(() => () => actions.release(owner), [actions, owner])
    return null
}

export function SavedPageRenderer() {
    const host = useSavedPageHostLogic()
    const hasRequestedPresentation = useNativeLogicValue(
        host,
        (state) => state.hasRequestedPresentation,
    )
    if (!hasRequestedPresentation) return null
    return <MountedSavedPageRenderer />
}

/**
 * Shows the saved screen, a page of the web deployment, in a WebView. Its UI
 * comes from the web app, so a deployment changes it without an app update.
 */
function MountedSavedPageRenderer() {
    const { background, services, globalState } = useAppContext()
    const host = useSavedPageHostLogic()
    const presentation = useNativeLogicValue(
        host,
        (state) => state.presentation,
    )
    const visible = presentation?.visible === true
    const tokens = useNativeTokens()
    const webViewRef = useRef<WebView>(null)
    const pageUrl = services.nativeRuntime.getMobileWebAppUrl(
        MOBILE_SAVED_PAGE_PATH,
    )
    const { logic } = useNativeLogic({
        LogicClass: SavedPageRendererLogic,
        deps: {
            savedPage: background.savedPage,
            errorHandling: services.errorHandling,
            host: host.remoteInterface,
        },
        inputs: {
            webViewRef,
            pageUrl,
            screenId: presentation?.screenId ?? null,
            themeVariant: globalState.colorTheme,
            processingRequestId: presentation?.processingRequestId ?? null,
            saveError: presentation?.saveError ?? null,
            saveQueue: presentation?.saveQueue ?? emptySaveQueue,
            readerReady: presentation?.readerReady === true,
            readerError: presentation?.readerError ?? null,
            canAnnotate: presentation?.canAnnotate === true,
        },
    })
    // Effect: hardware back button listener while the saved page is visible.
    useEffect(() => {
        if (!visible) return
        return services.nativeInteraction.subscribeToHardwareBackPress(() => {
            logic.sendBack()
            return true
        })
    }, [logic, services.nativeInteraction, visible])

    return (
        <SavedPageFrame
            $visible={visible}
            edges={
                services.nativeHostEnvironment.isNativeDesktopHost()
                    ? ['left', 'right']
                    : ['top', 'left', 'right']
            }
            pointerEvents={visible ? 'auto' : 'none'}
            accessibilityViewIsModal={visible}
            accessibilityElementsHidden={!visible}
            importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
        >
            <KeyboardAvoidingView
                style={{ flex: 1, backgroundColor: tokens.background }}
                behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            >
                <WebView
                    ref={webViewRef}
                    source={{
                        uri: pageUrl,
                    }}
                    originWhitelist={MOBILE_WEBVIEW_ORIGIN_WHITELIST}
                    injectedJavaScriptBeforeContentLoaded={
                        services.nativeRuntime.webBackendConfigScript
                    }
                    onLoadStart={logic.handleLoadStart}
                    onNavigationStateChange={logic.handleNavigationStateChange}
                    onShouldStartLoadWithRequest={logic.handleShouldStartLoad}
                    onMessage={logic.handleMessage}
                    style={{ flex: 1, backgroundColor: tokens.background }}
                    containerStyle={{ backgroundColor: tokens.background }}
                    scrollEnabled={false}
                    bounces={false}
                    automaticallyAdjustContentInsets={false}
                    contentInsetAdjustmentBehavior="never"
                    hideKeyboardAccessoryView={true}
                    keyboardDisplayRequiresUserAction={false}
                    sharedCookiesEnabled={true}
                    cacheEnabled={true}
                    incognito={false}
                    webviewDebuggingEnabled={__DEV__}
                />
            </KeyboardAvoidingView>
        </SavedPageFrame>
    )
}

const SavedPageFrame = (
    props: ComponentProps<typeof SafeAreaView> & { $visible: boolean },
) => {
    const { $visible: _visible, style, ...rest } = props
    return (
        <SafeAreaView
            {...rest}
            style={[
                {
                    position: 'absolute',
                    top: 0,
                    bottom: 0,
                    left: 0,
                    right: 0,
                    zIndex: 110,
                    opacity: props.$visible ? 1 : 0,
                },
                style,
            ]}
        />
    )
}
