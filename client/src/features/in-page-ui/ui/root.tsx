import { ResponsiveToastProvider } from '@/features/core/ui/components/responsive-toast-provider'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { cva } from 'class-variance-authority'
import { lazy, Suspense, useSyncExternalStore, type ComponentType } from 'react'

import { CSContextProvider } from '@/content-script/context-provider'
import type { CSContextType } from '@/content-script/types'
import { FullScreenOverlayLogic } from '@/features/global-ui-state/ui/full-screen-overlay/logic'
import { FullScreenOverlayFrame } from '@/features/global-ui-state/ui/full-screen-overlay/frame'
import { useOverlay } from '@/features/core/ui/components/overlay'
import { MEMEX_POPOUT_PORTAL_ROOT_ATTRIBUTE } from '@/features/core/ui/components/overlay/environment'
import { OverlayProvider } from '@/features/in-page-ui/ui/overlay-provider'
import { MemexThemeProvider } from '@/features/ui-theme/memex-theme-provider'
import { ExtUIContextProvider } from '@/ui-scripts/context-provider'
import { HostPageThemeLogic } from '@/utils/theme'
import {
    getSystemUITheme,
    subscribeToSystemUIThemeChange,
} from '@/utils/ui-theme-bootstrap'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { FontLoader } from '@/features/ui-theme/font-loader'
import { ErrorBox } from './error-box'
import { HighlightingTooltip } from './highlighting-tooltip'
import { SaveNotification } from './save-notification'
import type { Props as SidebarProps } from './sidebar'

import type {
    MobileBrowserNavigationControls,
    SidebarRuntimeRenderMode,
} from '@/features/in-page-ui/sidebar-runtime/types'
import { VideoActionMenu } from '@/features/media-transcription/ui/video-action-menu'
import { getSocialVideoPostTypeForHost } from '@/features/media-transcription/utils/social-post-video'
import { resolveCurrentContentEntity } from '@/ui-scripts/content-entity-cache'
import { YouTubeInjection } from '@/ui-scripts/ui-capabilities'
import { isMemexTutorialPage } from '@/utils/memex-url-utils'
import { useFullScreenOverlayState } from '@/features/global-ui-state/ui/full-screen-overlay/state'
import { useLogic } from '@/features/core/logic/use-logic'
import { InPageUiRootLogic } from './in-page-ui-root-logic'
import type { Tab } from '../types'
import type { MobilePageHelperSidebarOpener } from '@/features/in-page-ui/page-helper/types'

export type LinkedInPostTagPickerBridgeComponent = ComponentType<
    Pick<CSContextType, 'bgModules' | 'events'>
>

export interface Props extends Omit<CSContextType, 'globalState'> {
    renderMode?: SidebarRuntimeRenderMode
    mobileBrowserNavigation?: MobileBrowserNavigationControls
    defaultSidebarMode?: 'overlay' | 'sideBySide'
    defaultSidebarTab?: Tab
    defaultSidebarQueryMode?: 'search' | 'ask'
    useDocumentFlowSidepanel?: boolean
    suppressLoadStateReinitialize?: boolean
    forceInitialSidebarOpen?: boolean
    forceMobileSidebarLayout?: boolean
    forceDesktopSidebarLayout?: boolean
    onMobileUiReady?: () => void
    onSidebarReady?: () => void
    renderLinkedInPostTagPickerBridge?: LinkedInPostTagPickerBridgeComponent
    /**
     * The sidebar (`./sidebar`). The caller passes it, so a runtime can load
     * it lazily instead of with the rest of the in-page UI. The mobile page
     * helper passes none: its sidebar is the sidebar view.
     */
    SidebarComponent?: ComponentType<SidebarProps>
    /**
     * The mobile page helper on a third-party page. Actions that need the
     * user's library or account (tags, credits, support) open the sidebar
     * view instead.
     */
    mobilePageHelper?: MobilePageHelperSidebarOpener
}

// The Kindle overlays show only on Kindle pages after a login, so their code loads on demand.
const KindleLoginCompleteOverlay = lazy(async () => {
    const module =
        await import('@/features/kindle-import/ui/content-script/login-complete-overlay')
    return { default: module.KindleLoginCompleteOverlay }
})

const KindleNotebookSyncButton = lazy(async () => {
    const module =
        await import('@/features/kindle-import/ui/content-script/notebook-sync-button')
    return { default: module.KindleNotebookSyncButton }
})

// Load the injections when their location checks pass. The Reddit check
// includes Memex, localhost, and tutorial pages.
const RedditInjection = lazy(async () => {
    const module = await import('@/features/reddit/ui')
    return { default: module.RedditInjection }
})

const InstagramVideoProgressController = lazy(async () => {
    const module =
        await import('@/features/instagram/ui/video-progress-controller')
    return { default: module.InstagramVideoProgressController }
})

// The video button acts only on social video hosts, and styles its own shadow
// roots there, so its code and the UI stylesheet it bundles load only there.
const VideoTranscription = lazy(async () => {
    const module =
        await import('@/features/media-transcription/ui/video-actionbutton')
    return { default: module.VideoTranscription }
})

// The hosts `RedditInjectionLogic` injects on.
function isRedditInjectionLocation(): boolean {
    if (typeof window === 'undefined') {
        return false
    }
    const hostname = window.location.hostname
    return (
        hostname.includes('reddit.com') ||
        hostname.includes('memex.garden') ||
        hostname.includes('localhost') ||
        isMemexTutorialPage(window.location.href)
    )
}

function isInstagramLocation(): boolean {
    if (typeof window === 'undefined') {
        return false
    }
    const hostname = window.location.hostname.toLowerCase()
    return hostname === 'instagram.com' || hostname.endsWith('.instagram.com')
}

function resolveKindleImportMarketplaceDomain(): string | undefined {
    if (
        typeof window === 'undefined' ||
        !window.location.hostname.startsWith('read.')
    ) {
        return undefined
    }

    return window.location.hostname.replace(/^read\./, '')
}

function isYouTubeWatchLocation(
    url?: string,
    options?: { includeEmbed?: boolean },
): boolean {
    const locationUrl =
        url ?? (typeof window !== 'undefined' ? window.location.href : null)
    if (!locationUrl) {
        return false
    }

    let parsedUrl: URL
    try {
        parsedUrl = new URL(locationUrl)
    } catch {
        return false
    }

    const hostname = parsedUrl.hostname.toLowerCase()
    return (
        hostname === 'youtu.be' ||
        hostname.endsWith('.youtu.be') ||
        ((hostname === 'youtube.com' || hostname.endsWith('.youtube.com')) &&
            (parsedUrl.pathname.startsWith('/watch') ||
                parsedUrl.pathname.startsWith('/shorts') ||
                (options?.includeEmbed === true &&
                    parsedUrl.pathname.startsWith('/embed'))))
    )
}

function getSystemDarkModeSnapshot(): boolean {
    return (
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        getSystemUITheme() === 'dark'
    )
}

export const InPageUiRoot = (props: Props) => {
    const { logic, state } = useLogic({
        LogicClass: InPageUiRootLogic,
        deps: {},
    })
    // A destructured callback ref keeps React Compiler from treating `logic` as a ref.
    const { setPortalRoot } = logic
    const { globalLogic, SidebarComponent, mobilePageHelper } = props
    const { fullScreenOverlayRegistry } = props.uiCapabilities.inPageUi
    const globalState = useLogicState(globalLogic)
    const settingsState = useLogicState(props.globalLogic.plugins.settings)
    const currentContentEntityType =
        resolveCurrentContentEntity(globalState)?.type
    const colorTheme = globalState.colorTheme
    const isTutorialDomain = globalState.isTutorialDomain
    const saveNotification = globalState.saveNotification
    const saveNotificationTagPicker = globalState.saveNotificationTagPicker
    const kindleImportLoginCompleteOverlay =
        globalState.kindleImportLoginCompleteOverlay
    const kindleImportNotebookSyncButton =
        globalState.kindleImportNotebookSyncButton
    const saveNotificationTagShortcut =
        settingsState.settings?.shortcuts.actions.find(
            (action) => action.id === 'addTag' && action.config.enabled,
        )?.config.shortcut
    const LinkedInPostTagPickerBridge = props.renderLinkedInPostTagPickerBridge
    const isViewerFrame = props.renderMode === 'viewer-frame'
    const shouldRenderYoutubeInjection =
        currentContentEntityType === 'youtube' ||
        currentContentEntityType === 'youtubeShorts' ||
        (props.renderMode === 'mobile-browser' &&
            (isYouTubeWatchLocation(props.mobileBrowserNavigation?.url, {
                includeEmbed: true,
            }) ||
                isYouTubeWatchLocation(undefined, { includeEmbed: true })))
    const fullScreenOverlay = useFullScreenOverlayState(
        props.globalLogic.fullScreenOverlayStore,
    )
    const { logic: fullScreenLogic } = useLogic({
        LogicClass: FullScreenOverlayLogic,
        deps: { globalLogic: props.globalLogic },
        inputs: {
            dismissible: fullScreenOverlay?.dismissible,
            closing: fullScreenOverlay?.closing,
        },
    })
    const fullScreenBinding = useOverlay({
        kind: 'dialog',
        documentSurface: 'injected',
        isOpen: fullScreenOverlay != null,
        onClose: fullScreenLogic.handleClose,
        shouldClose: () =>
            fullScreenOverlay?.dismissible !== false &&
            !fullScreenLogic.getIsClosing(),
        disableOverlayRegistration: fullScreenOverlay?.dismissible === false,
        closeOnClickOutside:
            fullScreenOverlay?.dismissible !== false &&
            !fullScreenOverlay?.isClickThrough,
        deferClose: true,
        portalContainer: state.portalRoot ?? undefined,
        overlayHandlers: {
            registerOverlay: fullScreenLogic.registerOverlay,
            unregisterOverlay: fullScreenLogic.unregisterOverlay,
            getOverlayZIndex: fullScreenLogic.getOverlayZIndex,
            shouldHandleEscape: fullScreenLogic.shouldHandleEscape,
        },
    })
    const FullScreenContent = fullScreenOverlay
        ? fullScreenOverlayRegistry[fullScreenOverlay.type]
        : null
    const isKindleImportPopupOverlay =
        kindleImportLoginCompleteOverlay?.displayMode === 'popup'
    const shouldRenderKindleImportOverlay =
        kindleImportLoginCompleteOverlay != null
    const { state: hostPageThemeState } = useLogic({
        LogicClass: HostPageThemeLogic,
        deps: {},
    })
    const hostPageTheme = hostPageThemeState.theme
    const isSystemDarkMode = useSyncExternalStore(
        subscribeToSystemUIThemeChange,
        getSystemDarkModeSnapshot,
    )

    const defaultTheme =
        hostPageTheme === 'unknown'
            ? isSystemDarkMode
                ? 'dark'
                : 'light'
            : hostPageTheme

    return (
        <ExtUIContextProvider {...props} lifecycle="external">
            <CSContextProvider shadowRoot={props.shadowRoot}>
                <OverlayProvider>
                    <MemexThemeProvider
                        theme={colorTheme}
                        defaultTheme={defaultTheme}
                        cssVariableTarget={props.shadowRoot}
                        iconsService={props.services.icons}
                    >
                        <FontLoader />
                        <div
                            ref={setPortalRoot}
                            {...{
                                [MEMEX_POPOUT_PORTAL_ROOT_ATTRIBUTE]: 'true',
                            }}
                            className={cn(
                                shadowRootIsolationVariants({
                                    touchPassthrough: Boolean(
                                        props.renderMode === 'mobile-browser' ||
                                        isViewerFrame,
                                    ),
                                }),
                                undefined,
                            )}
                        >
                            {SidebarComponent &&
                            !isViewerFrame &&
                            !isKindleImportPopupOverlay ? (
                                <SidebarComponent
                                    {...props}
                                    portalRoot={state.portalRoot ?? undefined}
                                    renderMode={props.renderMode}
                                    mobileBrowserNavigation={
                                        props.mobileBrowserNavigation
                                    }
                                    initialMobileActionSidebarVisible={
                                        props.mobileBrowserNavigation
                                            ?.initialActionSidebarVisible
                                    }
                                    defaultSidebarMode={
                                        props.defaultSidebarMode
                                    }
                                    defaultTab={props.defaultSidebarTab}
                                    defaultQueryMode={
                                        props.defaultSidebarQueryMode
                                    }
                                    useDocumentFlowSidepanel={
                                        props.useDocumentFlowSidepanel
                                    }
                                    suppressLoadStateReinitialize={
                                        props.suppressLoadStateReinitialize
                                    }
                                    forceInitialSidebarOpen={
                                        props.forceInitialSidebarOpen
                                    }
                                    forceMobileSidebarLayout={
                                        props.forceMobileSidebarLayout
                                    }
                                    forceDesktopSidebarLayout={
                                        props.forceDesktopSidebarLayout
                                    }
                                    onMobileUiReady={props.onMobileUiReady}
                                    onSidebarReady={props.onSidebarReady}
                                />
                            ) : null}
                            <HighlightingTooltip
                                {...props}
                                portalRoot={state.portalRoot ?? undefined}
                            />
                            {shouldRenderYoutubeInjection ? (
                                <YouTubeInjection
                                    {...props}
                                    viewerSourceUrl={
                                        props.renderMode === 'mobile-browser'
                                            ? props.mobileBrowserNavigation?.url
                                            : undefined
                                    }
                                    showTutorialActionBarFrame={
                                        isTutorialDomain
                                    }
                                />
                            ) : null}
                            {isRedditInjectionLocation() ? (
                                <Suspense fallback={null}>
                                    <RedditInjection />
                                </Suspense>
                            ) : null}
                            {typeof window !== 'undefined' &&
                            getSocialVideoPostTypeForHost(
                                window.location.hostname,
                            ) ? (
                                <Suspense fallback={null}>
                                    <VideoTranscription {...props} />
                                </Suspense>
                            ) : null}
                            <ResponsiveToastProvider
                                portalContainer={state.portalRoot ?? undefined}
                                // The sidebar and ribbon sit at the right edge.
                                desktopPosition={'bottom-left'}
                            >
                                <ErrorBox
                                    onOpenHelpDesk={
                                        mobilePageHelper
                                            ? () =>
                                                  mobilePageHelper.openSidebar(
                                                      'menu',
                                                  )
                                            : undefined
                                    }
                                />
                            </ResponsiveToastProvider>
                            <SaveNotification
                                notification={saveNotification}
                                tagPicker={saveNotificationTagPicker}
                                onAddTag={
                                    mobilePageHelper
                                        ? () =>
                                              mobilePageHelper.openSidebar(
                                                  'addTag',
                                              )
                                        : () =>
                                              props.globalLogic.openSaveNotificationTagPicker()
                                }
                                onTagSelected={
                                    props.globalLogic.selectSaveNotificationTag
                                }
                                onCloseTagPicker={
                                    props.globalLogic
                                        .closeSaveNotificationTagPicker
                                }
                                onInteractionChange={
                                    props.globalLogic
                                        .setSaveNotificationInteraction
                                }
                                tagShortcut={saveNotificationTagShortcut}
                                onClose={() =>
                                    props.globalLogic.hideSaveNotification()
                                }
                                onAddCredits={
                                    mobilePageHelper
                                        ? () =>
                                              mobilePageHelper.openSidebar(
                                                  'menu',
                                              )
                                        : () =>
                                              props.globalLogic.openAddCreditsFromReminder()
                                }
                            />
                            {LinkedInPostTagPickerBridge ? (
                                <LinkedInPostTagPickerBridge
                                    bgModules={props.bgModules}
                                    events={props.events}
                                />
                            ) : null}
                            {isInstagramLocation() ? (
                                <Suspense fallback={null}>
                                    <InstagramVideoProgressController />
                                </Suspense>
                            ) : null}
                            <VideoActionMenu />
                            {shouldRenderKindleImportOverlay ? (
                                <Suspense fallback={null}>
                                    <KindleLoginCompleteOverlay
                                        bgModules={props.bgModules}
                                        bridgeService={
                                            props.services.kindleImportBridge
                                        }
                                        initialLastSyncAt={
                                            kindleImportLoginCompleteOverlay?.lastSyncAt
                                        }
                                        marketplaceDomain={
                                            kindleImportLoginCompleteOverlay?.marketplaceDomain ??
                                            resolveKindleImportMarketplaceDomain()
                                        }
                                        displayMode={
                                            kindleImportLoginCompleteOverlay?.displayMode
                                        }
                                        portalContainer="shadow-root"
                                        portalRoot={
                                            state.portalRoot ?? undefined
                                        }
                                        onFirstSyncStarted={({
                                            marketplaceDomain,
                                            syncsPerDay,
                                        }) =>
                                            props.globalLogic.showKindleImportNotebookSyncButton(
                                                {
                                                    marketplaceDomain,
                                                    lastSyncAt: null,
                                                    status: 'running',
                                                    syncsPerDay,
                                                },
                                            )
                                        }
                                        onClose={() =>
                                            props.globalLogic.dismissKindleImportLoginComplete()
                                        }
                                    />
                                </Suspense>
                            ) : null}
                            {kindleImportNotebookSyncButton &&
                            !isKindleImportPopupOverlay ? (
                                <Suspense fallback={null}>
                                    <KindleNotebookSyncButton
                                        bgModules={props.bgModules}
                                        bridgeService={
                                            props.services.kindleImportBridge
                                        }
                                        lastSyncAt={
                                            kindleImportNotebookSyncButton.lastSyncAt
                                        }
                                        marketplaceDomain={
                                            kindleImportNotebookSyncButton.marketplaceDomain
                                        }
                                        status={
                                            kindleImportNotebookSyncButton.status
                                        }
                                        syncsPerDay={
                                            kindleImportNotebookSyncButton.syncsPerDay
                                        }
                                    />
                                </Suspense>
                            ) : null}
                        </div>
                        {fullScreenOverlay && state.portalRoot != null ? (
                            <FullScreenOverlayFrame
                                overlay={fullScreenOverlay}
                                binding={fullScreenBinding}
                                content={FullScreenContent ?? undefined}
                                modal={false}
                            />
                        ) : null}
                    </MemexThemeProvider>
                </OverlayProvider>
            </CSContextProvider>
        </ExtUIContextProvider>
    )
}

const shadowRootIsolationVariants = cva(
    'block relative font-sans text-base text-foreground **:box-border',
    {
        variants: {
            touchPassthrough: {
                true: 'size-full overflow-visible pointer-events-none select-none',
                false: 'size-full pointer-events-auto select-auto',
            },
        },
    },
)
