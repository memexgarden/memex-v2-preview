import { ResponsiveToastProvider } from '@/features/core/ui/components/responsive-toast-provider'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { OverlayEnvironmentProvider } from '@/features/core/ui/components/overlay'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { ThemeProvider } from '@/features/ui-theme/provider'
import { MemexThemeProvider } from '@/features/ui-theme/memex-theme-provider'
import AuthPage from '@/features/auth/ui/auth-page'
import {
    ExtUIContextProvider,
    useUIContext,
} from '@/ui-scripts/context-provider'
import { FontLoader } from '@/features/ui-theme/font-loader'
import { OptionsContextProvider } from '@/options-script/context-provider'
import { setupWebPlatformContext } from '../web-platform-setup'
import { Dashboard } from '@/features/dashboard/ui'
import type { OptionsContextType } from '@/options-script/types'
import { ErrorBox } from '@/features/in-page-ui/ui/error-box'
import { isForcedMobileDashboard } from '@/features/dashboard/utils/is-forced-mobile-dashboard'
import { getDashboardAuthSyncConfig } from './auth-sync-config'
import { FullPageLoadingFallback } from '@/features/auth/ui/full-page-loading'
import { setupOnboardingOfferBackground } from '@/features/entitlements/background/setup-onboarding-offer'
import type { OnboardingOfferBackgroundRemoteInterface } from '@/features/entitlements/background/onboarding-offer-types'
import { WebAppLogic } from './web-app-logic'
import { exposeDashboardMcpCatalog } from '@/features/dashboard/mcp-discovery'
import { ExtensionPairingPage } from '@/features/self-hosting/web/extension-pairing-page'
import { SelfHostingUpdateOverlay } from '@/features/self-hosting/ui/update-overlay'
export interface Props extends OptionsContextType {
    onboardingOfferBackground: OnboardingOfferBackgroundRemoteInterface
}
export function WebApp(props: Props) {
    const { globalLogic } = useUIContext<OptionsContextType['globalLogic']>()
    const globalState = useLogicState(globalLogic)
    const user = globalState.user
    const hasAuthSession = globalState.hasAuthSession
    const loadState = globalState.loadState
    const colorTheme = globalState.colorTheme
    const authSyncConfig = getDashboardAuthSyncConfig({
        search: window.location.search,
        pathname: window.location.pathname,
        hasUser: !!user,
    })
    const { isForceMobile, mode, requestId } = authSyncConfig
    const isAuthRelay = mode === 'auth'
    const inputs1 = {
        ...props,
        currentUser: user,
        authMode: mode,
        requestId,
        shouldHandleAuthRelay: authSyncConfig.shouldHandleAuthRelay,
    }
    const { logic, state } = useLogic({
        LogicClass: WebAppLogic,
        deps: {
            browserWindow: window,
            services: props.services,
            bgModules: props.bgModules,
            storage: props.storage,
            globalLogic,
        },
        inputs: inputs1,
    })
    const isExtensionPairingRoute =
        window.location.pathname === '/auth/extension-pairing' ||
        window.location.pathname === '/auth/extension-pairing/'
    let content: ReactNode
    if (
        hasAuthSession == null ||
        loadState === 'running' ||
        loadState === 'pristine' ||
        state.completeAuthState === 'running' ||
        state.completeAuthState === 'success' ||
        (hasAuthSession === true && user == null)
    ) {
        content = <FullPageLoadingFallback />
    } else if (hasAuthSession === false && isExtensionPairingRoute) {
        content = (
            <AuthPage
                {...props}
                disableSuccessState
                onSuccess={() => window.location.reload()}
            />
        )
    } else if (hasAuthSession === false) {
        content = (
            <AuthPage
                {...props}
                skipTutorialRedirect={isAuthRelay}
                disableSuccessState
                onSuccess={logic.completeAuth}
            />
        )
    } else if (isExtensionPairingRoute) {
        content = <ExtensionPairingPage auth={props.bgModules.auth} />
    } else if (isAuthRelay) {
        content = null
    } else {
        content = <Dashboard {...props} forceMobile={isForceMobile} />
    }
    return (
        <MemexThemeProvider
            theme={colorTheme}
            iconsService={props.services.icons}
        >
            <FontLoader />
            {content}
            {!isExtensionPairingRoute &&
            !isAuthRelay &&
            hasAuthSession === true ? (
                <SelfHostingUpdateOverlay auth={props.bgModules.auth} />
            ) : null}
            <ResponsiveToastProvider>
                <ErrorBox />
            </ResponsiveToastProvider>
        </MemexThemeProvider>
    )
}
async function bootWebApp() {
    exposeDashboardMcpCatalog({
        document,
        location: window.location,
        window,
    })
    const container = document.getElementById('app')
    const root = createRoot(container!)
    const bootTheme =
        document.documentElement.dataset.memexTheme === 'light'
            ? 'light'
            : 'dark'
    root.render(
        <OverlayEnvironmentProvider anchor={container!}>
            <ThemeProvider defaultTheme={bootTheme}>
                <FontLoader />
                <FullPageLoadingFallback />
            </ThemeProvider>
        </OverlayEnvironmentProvider>,
    )
    const context = await setupWebPlatformContext({
        disableExtensionAuthSync: isForcedMobileDashboard(
            window.location.search,
            window.location.pathname,
        ),
    })
    const onboardingOfferBackground = setupOnboardingOfferBackground(window)
    const style = document.createElement('style')
    style.id = 'memex-global-styles'
    // Reviewed: RX-09
    style.textContent = `
        html.memex-side-by-side {
            margin-right: var(--memex-sidebar-width) !important;
            width: calc(100% - var(--memex-sidebar-width)) !important;
        }

        html.memex-side-by-side body {
            max-width: 100% !important;
            overflow-x: hidden !important;
        }
    `
    document.head.appendChild(style)
    root.render(
        <OverlayEnvironmentProvider anchor={container!}>
            <ExtUIContextProvider {...context}>
                <OptionsContextProvider>
                    <WebApp
                        {...context}
                        onboardingOfferBackground={onboardingOfferBackground}
                    />
                </OptionsContextProvider>
            </ExtUIContextProvider>
        </OverlayEnvironmentProvider>,
    )
}
bootWebApp()
export default WebApp
