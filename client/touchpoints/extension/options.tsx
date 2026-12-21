import { ConsoleLoggerService } from '@app/common/features/core/services/console-logger-service'
import { ResponsiveToastProvider } from '@/features/core/ui/components/responsive-toast-provider'
import { UIFrontendAppProvider } from '@/ui-scripts/frontend-app-runtime'
import AuthPage from '@/features/auth/ui/auth-page'
import '@/features/core/ui/app.css'
import { Button } from '@/features/core/ui/coss/button'
import { Spinner } from '@/features/core/ui/coss/spinner'
import HelpPage from '@/features/help/ui/help-page'
import { MemexThemeProvider } from '@/features/ui-theme/memex-theme-provider'
import { FontLoader } from '@/features/ui-theme/font-loader'
import { ThemeProvider } from '@/features/ui-theme/provider'
import type { ReactNode } from 'react'
import ReactDOM from 'react-dom/client'
import { OverlayEnvironmentProvider } from '@/features/core/ui/components/overlay'

import {
    Dialog,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogPanel,
    DialogPopup,
    DialogTitle,
} from '@/features/core/ui/coss/dialog'
import { useOverlay } from '@/features/core/ui/components/overlay'

import { createRpcClient } from '@/features/web-extension-rpc'
import { WebExtensionRpcTransport } from '@/features/web-extension-rpc/transports/web-extension'
import { setupContentScriptServices } from '@/services/content-script'
import { createAppRuntimeConfig } from '@/services/shared/runtime-config'
import { createAppUICapabilities } from '@/ui-scripts/app-ui-capabilities'
import { ExtUIContextProvider } from '@/ui-scripts/context-provider'

import type { BackgroundModuleRemoteInterfaces } from '@/background-worker/types'
import { OptionsScriptGlobalUILogic } from '@/features/global-ui-state/ui/options-script-logic'
import { ErrorBox } from '@/features/in-page-ui/ui/error-box'
import { OptionsContextProvider } from '@/options-script/context-provider'
import { OptionsContextType } from '@/options-script/types'
import { useLogic } from '@/features/core/logic/use-logic'

import { FullPageLoadingFallback } from '@/features/auth/ui/full-page-loading'
import { initializeExtensionBackendProfile } from '@/features/self-hosting/extension/backend-profiles'
import { setupExtensionBackendProfileConfig } from '@/features/app-runtime/setup-extension-backend-profiles'
import { BackendProfilesPage } from '@/features/self-hosting/extension/backend-profiles-page'
import {
    DEFAULT_UI_THEME_PREFERENCE,
    resolveUIThemePreference,
} from '@/utils/ui-theme-bootstrap'
import {
    getViewerRedirectUrlFromLocation,
    OptionsPageLogic,
    type PermissionReason,
} from './options-page-logic'

const logger = new ConsoleLoggerService({ minLevel: 'debug' })

const PERMISSION_COPY: Record<
    PermissionReason,
    { title: string; text: string }
> = {
    'auto-update': {
        title: 'Enable Automatic Re-injection',
        text: 'To enable automatic re-injection of Memex after updates, we need permission to access websites.',
    },
    'video-transcription': {
        title: 'Enable Video Transcription',
        text: 'To extract audio from videos for transcription, Memex needs permission to access websites.',
    },
}

function formatRpcErrorContext(params: {
    prefix: string
    moduleName: unknown
    methodName?: unknown
    event?: unknown
}): string {
    const segments = [String(params.prefix), String(params.moduleName)]

    if (params.methodName != null) {
        segments.push(`.${String(params.methodName)}`)
    }
    if (params.event != null) {
        segments.push(`:${String(params.event)}`)
    }

    return segments.join('')
}

function createOptionsDependencies() {
    const rpcTransport = new WebExtensionRpcTransport({
        onError: (error, { moduleName, methodName, event }) => {
            bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: formatRpcErrorContext({
                        prefix: 'unified-ui-rpc-failure:',
                        moduleName,
                        methodName,
                        event,
                    }),
                    errorClass: 'red',
                },
            })
        },
    })
    const bgModules =
        createRpcClient<BackgroundModuleRemoteInterfaces>(rpcTransport)
    const services = setupContentScriptServices({
        window,
        webExtAPIs: chrome,
        document,
        bgModules,
        runtimeConfig: createAppRuntimeConfig(),
    })
    return { rpcTransport, bgModules, services }
}

const App = ({
    rpcTransport,
    bgModules,
    services,
}: ReturnType<typeof createOptionsDependencies>) => {
    const { logic: pageLogic, state: pageState } = useLogic({
        LogicClass: OptionsPageLogic,
        deps: { bgModules, logger },
    })
    const {
        route,
        showPermissionPrompt,
        autoAttemptFailed,
        isPermissionProcessing,
        permissionReason,
        initialTheme,
    } = pageState

    const inputs1 = {
        initialTheme:
            initialTheme ??
            resolveUIThemePreference(DEFAULT_UI_THEME_PREFERENCE),
        closeTab: () => {
            window.close()
        },
    }
    const { logic: globalLogic, state: globalState } = useLogic({
        LogicClass: OptionsScriptGlobalUILogic,
        deps: { services, bgModules, rpcTransport },
        inputs: inputs1,
    })

    const contentViewerFilesStorage = globalLogic.contentViewerFilesStorage

    const isSystemDarkMode =
        window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches

    const viewerRedirectUrl = getViewerRedirectUrlFromLocation()

    const permissionOverlay = useOverlay({
        kind: 'dialog',
        isOpen: showPermissionPrompt,
        documentSurface: 'owned',
        zIndex: 10000,
        shouldClose: () => false,
    })
    if (!initialTheme || viewerRedirectUrl) {
        return (
            <ThemeProvider defaultTheme={isSystemDarkMode ? 'dark' : 'light'}>
                <FontLoader />
                <FullPageLoadingFallback />
            </ThemeProvider>
        )
    }

    const context: OptionsContextType = {
        uiCapabilities: createAppUICapabilities(),
        services,
        bgModules,
        storage: {
            contentViewerFiles: contentViewerFilesStorage,
        },
        globalLogic,
        events: globalLogic.events,
        globalState,
    }

    let content: ReactNode
    if (showPermissionPrompt) {
        const copy = permissionReason
            ? PERMISSION_COPY[permissionReason]
            : PERMISSION_COPY['auto-update']

        content = (
            <Dialog
                {...permissionOverlay.rootProps}
                {...permissionOverlay.modalProps}
            >
                <DialogPopup
                    portalProps={permissionOverlay.portalProps}
                    {...permissionOverlay.popupProps}
                    {...permissionOverlay.focusProps}
                    aria-label={copy.title}
                    role="alertdialog"
                    showCloseButton={false}
                    bottomStickOnMobile={false}
                >
                    {isPermissionProcessing ? (
                        <DialogPanel aria-busy={'true'}>
                            <Spinner className={'size-5'} />
                        </DialogPanel>
                    ) : autoAttemptFailed ? (
                        <>
                            <DialogHeader>
                                <DialogTitle>{copy.title}</DialogTitle>
                                <DialogDescription>
                                    {copy.text}
                                </DialogDescription>
                            </DialogHeader>
                            <DialogFooter>
                                <Button
                                    onClick={pageLogic.cancelPermissionPrompt}
                                    variant="outline"
                                    size="default"
                                >
                                    {'Cancel'}
                                </Button>
                                <Button
                                    onClick={pageLogic.grantPermission}
                                    variant="default"
                                    size="default"
                                >
                                    {'Grant Permission'}
                                </Button>
                            </DialogFooter>
                        </>
                    ) : null}
                </DialogPopup>
            </Dialog>
        )
    } else if (route === 'auth') {
        content = <AuthPage {...context} />
    } else if (route === 'instances') {
        content = <BackendProfilesPage />
    } else {
        content = <HelpPage />
    }

    return (
        <ExtUIContextProvider {...context}>
            <OptionsContextProvider>
                <MemexThemeProvider
                    theme={globalState.colorTheme}
                    defaultTheme={isSystemDarkMode ? 'dark' : 'light'}
                    iconsService={context.services.icons}
                >
                    <FontLoader />
                    {content}
                    <ResponsiveToastProvider>
                        <ErrorBox />
                    </ResponsiveToastProvider>
                </MemexThemeProvider>
            </OptionsContextProvider>
        </ExtUIContextProvider>
    )
}

const rootEl = document.getElementById('app')
if (!rootEl) {
    throw new Error('Root element not found')
}

const root = ReactDOM.createRoot(rootEl)
setupExtensionBackendProfileConfig()
void initializeExtensionBackendProfile()
    .then(() => {
        const deps = createOptionsDependencies()
        root.render(
            <OverlayEnvironmentProvider anchor={rootEl}>
                <UIFrontendAppProvider
                    context={{
                        services: deps.services,
                        bgModules: deps.bgModules,
                    }}
                >
                    <App {...deps} />
                </UIFrontendAppProvider>
            </OverlayEnvironmentProvider>,
        )
    })
    .catch((error) => {
        logger.error('Failed to initialize extension backend profile', {
            error,
        })
        rootEl.textContent =
            'Could not load the selected Memex instance. Reload the extension to try again.'
    })
