import { snapshotInlineStyle, restoreInlineStyle } from './sidebar-inline-style'
import { normalizeComparableUrl, isYoutubeUrl } from './sidebar-url'
import {
    Suspense,
    useEffect,
    useLayoutEffect,
    type FC,
    type MouseEvent as ReactMouseEvent,
    type ReactNode,
} from 'react'
import { Popover, PopoverPopup } from '@/features/core/ui/coss/popover'
import { useOverlay } from '@/features/core/ui/components/overlay'
import { getOverlayStackZIndex } from '@/features/global-ui-state'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { GlassButton } from '@/features/core/ui/project-registry/overlay-button/glass'
import { MOBILE_SIDEBAR_MAX_VIEWPORT_WIDTH } from '../../phone-shell/types'
import { MOBILE_BROWSER_ACTION_SIDEBAR_WIDTH_PX } from '@/features/mobile-browser/ui/mobile-browser-bridge'
import { cva } from 'class-variance-authority'
import {
    PhoneShell,
    type PhoneShellActionConfig,
    type PhoneShellActionId,
    type PhoneShellHostAdapter,
} from '@/features/in-page-ui/phone-shell/ui'

import { Badge as SharedBadge } from '@/features/core/ui/coss/badge'
import { lazySurface } from '@/features/global-ui-state/ui/full-screen-overlay/lazy-surface'
import { SidebarTrigger } from './sidebar-trigger'
import { SidebarDashboard } from './dashboard-surface'

import {
    Button as RoundCloseButton,
    Button as SharedButtonComponent,
} from '@/features/core/ui/coss/button'
/** Owns Sidebar browser subscriptions and lifecycle cleanup. */
import { ConfirmationDialogView } from '@/features/core/ui/components/confirmation-dialog'

import { ContextualActionHeader } from '@/features/contextual-actions/ui'
import { KeyDisplay } from '@/features/core/ui/components/key-display'
import type { Placement } from '@/features/core/ui/components/overlay'
import { Button as ButtonComponent } from '@/features/core/ui/coss/button'
import { Spinner as LoadingIndicator } from '@/features/core/ui/coss/spinner'
import { ThemePreferenceSwitch } from '@/features/ui-theme/ui/theme-preference-switch'
import type {
    MobileBrowserNavigationControls,
    SidebarRuntimeRenderMode,
} from '@/features/in-page-ui/sidebar-runtime/types'
import { resolveOnboardingFlowTargetFromUrl } from '@/features/onboarding/flow-definitions'
import { TagPicker } from '@/features/tag-picker/ui'
import { MobileTagPicker } from './mobile-tag-picker'
import { resolveCurrentContentEntity } from '@/ui-scripts/content-entity-cache'
import { isMemexGetStartedPage } from '@/utils/memex-url-utils'
import type { UIThemePreference } from '@/utils/ui-theme-bootstrap'
import { hasMemexExtensionInjection } from '@/features/auth/utils/has-extension-injection'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import Icon from '@/features/icons/icon'
import { SourceIcon } from '@/features/icons/source-icon'
import { IconSource } from '@/features/icons/types'
import { resolveOnboardingState } from '@app/common/features/onboarding/flow'
import { normalizeOnboardingPath } from '@app/common/features/onboarding/utils'
import { ContentEntity } from '@app/common/features/page-interactions/types'
import { shouldIncludeBottomSystemSafeArea } from '@/features/ui-environment/device-info'
import { normalizeActionRibbonOrder } from '@app/common/features/users/settings-storage'
import {
    DEFAULT_ACTION_RIBBON_ORDER,
    DEFAULT_HIGHLIGHT_COLORS,
    ShortcutActionId,
    type ActionRibbonItemId,
    type SidebarTriggerLocalConfig,
} from '@app/common/features/users/types'
import { getTweetIdFromUrl } from '@app/common/utils/url-utils/twitter-url'
import {
    FLOATING_SIDEBAR_WIDTH_PX,
    SIDEBAR_MIN_WIDTH,
} from './sidebar-constants'
export { SIDEBAR_MIN_WIDTH } from './sidebar-constants'
import { SidebarFrame } from './sidebar-frame'
import { FloatingSidebarHeader } from './floating-sidebar-header'
import { SidebarLayoutMenu } from './sidebar-layout-menu'
import { getDashboardInitialRouteForSidebarState } from './sidebar-open-request'
import {
    isButtonSelected,
    type ActionRibbonButtonConfig,
    type ButtonConfig,
} from './sidebar-button-config'
export type { ButtonConfig, ButtonContext } from './sidebar-button-config'
import { SidebarLogic } from './sidebar-logic'
import { SidebarLogicDependencies } from './logic-state'
import { SidebarViewLogic } from './sidebar-view-logic'
import { SidebarCurrentPageNotesLogic } from './sidebar-current-page-notes-logic'
import { SidebarPageLocationLogic } from './sidebar-page-location-logic'
import { resolveSidebarMode } from './sidebar-mode'

import { Switch as ToggleSwitch } from '@/features/core/ui/coss/switch'

import { HighlightColorPicker } from '@/features/in-page-ui/ui/highlighting-tooltip/highlight-color-picker'
import { MobileBottomSheetPortal } from '@/features/mobile-bottom-sheet'
import {
    captureTwitterTimelineScrollAnchor,
    isTwitterTimelineHost,
    scheduleTwitterTimelineScrollAnchorRestore,
} from '@/features/twitter/utils.ts/timeline-scroll-anchor'
import { getDashboardViewState } from '@/utils/dashboard-view-state'
import { MOBILE_BROWSER_HEADER_HEIGHT_PX } from '@/features/mobile-browser/ui/mobile-browser-bridge'

import {
    findCurrentSocialPostVideoElement,
    isSocialVideoPostUrl,
    isTranscribedSocialVideoPostType,
} from '@/features/media-transcription/utils/social-post-video'
import { findCurrentTweetVideoElement } from '@/features/media-transcription/utils/video-metadata'
import type { ReaderSidebarContent } from '@/features/reader-sidebar/types'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import {
    AudioLinesIcon,
    BanIcon,
    BotIcon,
    ChevronDownIcon,
    ChevronLeftIcon,
    ChevronUpIcon,
    CommentIcon,
    EllipsisIcon,
    HashIcon,
    HeartIcon,
    PanelLeftIcon,
    SearchIcon,
    SettingsIcon,
    Trash2Icon,
    XIcon,
} from '@/features/icons'

const AutoTaggingManagerOverlay = lazySurface(
    async () =>
        (await import('@/features/auto-tagging/ui')).AutoTaggingManagerOverlay,
)

const OnboardingResumeOverlay = lazySurface(
    async () =>
        (await import('@/features/onboarding/ui/resume-overlay'))
            .OnboardingResumeOverlay,
)

const ACTION_BAR_TOOLTIP_OFFSET_PX = 19
/** Default bottom bar actions of the phone in-app browser when no adapter is passed. */
const MOBILE_BROWSER_PHONE_SHELL_ACTION_IDS: PhoneShellActionId[] = [
    'savePage',
    'tags',
    'notes',
    'ask',
]
const MOBILE_DASHBOARD_ACTION_BAR_WIDTH = MOBILE_BROWSER_ACTION_SIDEBAR_WIDTH_PX

const resolveMobileBrowserPageScale = (
    viewportWidth: number,
    sidebarWidth: number,
): number => {
    if (viewportWidth <= 0 || sidebarWidth <= 0) {
        return 1
    }

    return Math.max(0, (viewportWidth - sidebarWidth) / viewportWidth)
}

function resolveExtensionUpdateVersion(
    releaseVersion: string,
    newVersion?: string,
): string {
    if (newVersion != null && newVersion.length > 0) {
        return newVersion
    }

    try {
        const manifestVersion = chrome.runtime?.getManifest?.().version
        if (manifestVersion != null && manifestVersion.length > 0) {
            return manifestVersion
        }
    } catch {
        // The runtime may already be invalidated by the time this overlay renders.
    }

    return releaseVersion
}

// The sidebar subscribes to the global state it shows, so callers do not pass it.
export interface Props extends Omit<SidebarLogicDependencies, 'globalState'> {
    portalRoot?: HTMLElement
    defaultSidebarMode?: 'overlay' | 'sideBySide'
    useDocumentFlowSidepanel?: boolean
    hideDashboardSidebarCloseAction?: boolean
    suppressLoadStateReinitialize?: boolean
    forceMobileSidebarLayout?: boolean
    forceDesktopSidebarLayout?: boolean
    renderMode?: SidebarRuntimeRenderMode
    mobileBrowserNavigation?: MobileBrowserNavigationControls
    phoneShellAdapter?: PhoneShellHostAdapter
    showContentLoadingState?: boolean
    onMobileUiReady?: () => void
    onSidebarReady?: () => void
    onMobileActionSidebarHiddenChange?: (isHidden: boolean) => void
    /**
     * For a host that shows the sidebar in a panel of its own (the mobile
     * sidebar view): whether a sidebar surface shows, and the sidebar width.
     */
    onPanelVisibilityChange?: (panel: {
        isVisible: boolean
        widthPx: number
    }) => void
    dashboardHeaderActions?: ReactNode
}

type ThemePreferenceOption = UIThemePreference

// SIDEBAR_MIN_WIDTH is exported from ./sidebar-constants above.

const ButtonLabelWithOptionalBadge = (props: {
    label: string
    badgeCount?: number
}) => {
    if (props.badgeCount == null) {
        return <>{props.label}</>
    }

    return (
        <SharedBadge
            className={cn('inline-flex items-center min-w-0', undefined)}
        >
            <span>{props.label}</span>
            <SharedBadge
                className={cn(
                    'inline-flex items-center justify-center min-w-3.5 h-3.5 box-border',
                    undefined,
                )}
            >
                {props.badgeCount}
            </SharedBadge>
        </SharedBadge>
    )
}

type SidebarShortcuts = NonNullable<
    SidebarLogicDependencies['globalLogic']['plugins']['settings']['state']['settings']
>['shortcuts']

function getActionShortcutKeys(
    shortcuts: SidebarShortcuts | undefined,
    shortcutId?: ShortcutActionId,
) {
    if (!shortcutId || !shortcuts?.config.enabled) {
        return null
    }

    const action = shortcuts.actions.find((a) => a.id === shortcutId)
    if (!action || !action.config.enabled) {
        return null
    }

    return action.config.shortcut
}

export const Sidebar: FC<Props> = (props: Props) => {
    const globalLogic = props.globalLogic
    const globalState = useLogicState(globalLogic)
    const colorTheme = globalState.colorTheme
    const colorThemePreference = globalState.colorThemePreference
    const isMobile = globalState.isMobile
    const deviceInfo = globalState.deviceInfo
    const loadState = globalState.loadState
    const pageReadyForStorageOps = globalState.pageReadyForStorageOps === true
    const extensionInvalidated = globalState.extensionInvalidated
    const showPermissionRequest = globalState.showPermissionRequest
    const newVersion = globalState.newVersion
    const user = globalState.user
    const currentContentEntity = resolveCurrentContentEntity(globalState)
    const autoTaggingProcessing = currentContentEntity
        ? globalState.contentProcessingByEntityId[currentContentEntity.id]
        : undefined
    const isOptimisticallySaved =
        currentContentEntity?.id != null &&
        globalState.optimisticSavedContentEntityIds.has(currentContentEntity.id)
    const pendingDeleteContentEntityId =
        globalState.pendingDeleteContentEntityId
    const showDeletePageConfirmation = globalState.showDeletePageConfirmation
    const deletePageState = globalState.deletePageState
    const { state: currentPageNotes } = useLogic({
        LogicClass: SidebarCurrentPageNotesLogic,
        deps: { globalLogic },
    })
    const { state: pageLocation } = useLogic({
        LogicClass: SidebarPageLocationLogic,
        deps: { globalLogic },
        inputs: { mobileBrowserUrl: props.mobileBrowserNavigation?.url },
    })

    const isMobileBrowser = props.renderMode === 'mobile-browser'
    const viewportHeight =
        deviceInfo?.viewportHeight ??
        (typeof window === 'undefined' ? 768 : window.innerHeight)
    const viewportWidth =
        deviceInfo?.viewportWidth ??
        (typeof window === 'undefined' ? 1024 : window.innerWidth)
    const sidebarViewState = getDashboardViewState({
        deviceInfo,
        forceMobile: isMobileBrowser,
        viewportHeight,
        viewportWidth,
    })
    const isMobileBrowserPhone =
        isMobileBrowser && sidebarViewState.viewType === 'mobilePhone'
    const isMobileBrowserTablet =
        isMobileBrowser && sidebarViewState.viewType === 'mobileTablet'
    const shouldUseLargeScreenMobileBrowserLayout =
        isMobileBrowser &&
        (props.forceDesktopSidebarLayout === true || isMobileBrowserTablet)
    const shouldUseMobileSidebarLayout =
        props.forceMobileSidebarLayout === true ||
        (!props.useDocumentFlowSidepanel &&
            !shouldUseLargeScreenMobileBrowserLayout &&
            (isMobile ||
                isMobileBrowserPhone ||
                viewportWidth <= MOBILE_SIDEBAR_MAX_VIEWPORT_WIDTH))
    const useMobileActionBarLayout = shouldUseMobileSidebarLayout
    const useTabletActionRibbon =
        !shouldUseMobileSidebarLayout && shouldUseLargeScreenMobileBrowserLayout
    const shouldUseSideBySideMobileBrowserLayout =
        shouldUseLargeScreenMobileBrowserLayout
    const useMobileOverlaySidebarLayout =
        useMobileActionBarLayout && !shouldUseSideBySideMobileBrowserLayout
    // On a phone, the shared phone frame shows floating glass bars and opens routes in a bottom sheet.
    const isMobileBrowserPhoneShell =
        props.renderMode === 'mobile-browser' &&
        props.forceMobileSidebarLayout === true
    const shouldUsePhoneShell =
        useMobileOverlaySidebarLayout &&
        (props.phoneShellAdapter != null || isMobileBrowserPhoneShell)

    const { logic, state } = useLogic({
        LogicClass: SidebarLogic,
        deps: {
            services: props.services,
            globalLogic: props.globalLogic,
            bgModules: props.bgModules,
            storage: props.storage,
        },
        inputs: {
            ribbonCloseDelayMs: props.ribbonCloseDelayMs,
            shortcutSaveRibbonVisibleMs: props.shortcutSaveRibbonVisibleMs,
            sayHelloFakeTimeout: props.sayHelloFakeTimeout,
            sendMessageButtonResetTimeout: props.sendMessageButtonResetTimeout,
            hostEnvironment: props.hostEnvironment,
            defaultTab: props.defaultTab,
            defaultQueryMode: props.defaultQueryMode,
            defaultSidebarMode: props.defaultSidebarMode,
            renderMode: props.renderMode,
            forceDesktopSidebarLayout: props.forceDesktopSidebarLayout,
            forceInitialSidebarOpen: shouldUsePhoneShell
                ? false
                : props.forceInitialSidebarOpen,
            hideMobileActionSidebarOnClose:
                props.hideMobileActionSidebarOnClose,
            onResizeStart: props.onResizeStart,
            onResizeEnd: props.onResizeEnd,
            onHostLayoutUpdate: props.onHostLayoutUpdate,
            initialWidth: props.initialWidth,
            maxWidth: props.maxWidth,
            loadState,
            events: props.events,
            uiCapabilities: props.uiCapabilities,
            shadowRoot: props.shadowRoot,
            onInitialized: props.onSidebarReady,
            suppressLoadStateReinitialize: props.suppressLoadStateReinitialize,
            onMobileActionSidebarHiddenChange:
                props.onMobileActionSidebarHiddenChange,
            initialMobileActionSidebarVisible:
                props.initialMobileActionSidebarVisible ??
                props.mobileBrowserNavigation?.initialActionSidebarVisible,
        },
    })

    const isObsidianHost =
        props.hostEnvironment === 'obsidian' ||
        props.hostEnvironment === 'obsidian-embed'
    const settingsPlugin = globalLogic.plugins.settings
    const settingsState = useLogicState(settingsPlugin)
    const autoTaggingState = useLogicState(globalLogic.plugins.autoTagging)
    const highlightColorsSetting = settingsState.settings?.highlightColors
    const inpageUiSettings = settingsState.settings?.inpageUi
    const shortcutsSettings = settingsState.settings?.shortcuts
    const hasActiveLibraryAutoTaggingRules = Object.values(
        autoTaggingState.rulesById ?? {},
    ).some((rule) => rule.enabled)
    const includeBottomSafeArea = shouldIncludeBottomSystemSafeArea(deviceInfo)
    const shouldAllowNonContentXHomeInjection =
        !pageReadyForStorageOps && pageLocation.isTwitterHomeTimelinePage
    const shouldRenderDefaultInjection =
        pageReadyForStorageOps || shouldAllowNonContentXHomeInjection
    const { releaseVersion } = props.services.runtimeConfig
    const updateVersion = resolveExtensionUpdateVersion(
        releaseVersion,
        newVersion,
    )
    const highlightColors =
        highlightColorsSetting?.config?.colors ?? DEFAULT_HIGHLIGHT_COLORS
    const highlightColorsArray = Array.isArray(highlightColors)
        ? highlightColors
        : Object.values(
              highlightColors as Record<
                  number,
                  { id: string; label: string; value: string }
              >,
          )
    const defaultHighlightColorId =
        highlightColorsSetting?.localConfig?.defaultColor ?? 1
    const sidebarTriggerSetting = inpageUiSettings?.find(
        (item) => item.id === 'sidebarTrigger',
    )
    const configuredActionRibbonOrder = (
        sidebarTriggerSetting?.localConfig as
            | SidebarTriggerLocalConfig
            | undefined
    )?.actionRibbonOrder
    const actionRibbonOrder = normalizeActionRibbonOrder(
        state.actionRibbonOrder ??
            configuredActionRibbonOrder ??
            DEFAULT_ACTION_RIBBON_ORDER,
    )
    const sidebarModeSetting = inpageUiSettings?.find(
        (item) => item.id === 'sidebarMode',
    )
    const triggerPosition =
        (sidebarTriggerSetting?.localConfig as { position?: 'top' | 'bottom' })
            ?.position ?? 'bottom'
    const triggerSize =
        (
            sidebarTriggerSetting?.localConfig as {
                size?: 'small' | 'medium' | 'large'
            }
        )?.size ?? 'medium'
    const currentUrl = currentContentEntity?.url ?? pageLocation.pageHref

    const isGetStartedPage = isMemexGetStartedPage(currentUrl)
    const shouldHideActionBarTooltips = isGetStartedPage
    let isTriggerBlocked =
        (sidebarTriggerSetting?.config?.blocklist?.some((blocklistItem) =>
            currentUrl.includes(blocklistItem),
        ) ||
            !sidebarTriggerSetting?.config?.enabled) ??
        false
    if (state.setForceOpen) {
        isTriggerBlocked = false
    }

    const onboardingPath = user?.onboardingPath
        ? normalizeOnboardingPath(user.onboardingPath)
        : null
    const resolvedOnboarding =
        onboardingPath != null
            ? resolveOnboardingState({
                  path: onboardingPath,
                  runtime: {
                      platform: 'desktop',
                      extensionInstalled: true,
                  },
              })
            : null
    const firstContentStepId =
        resolvedOnboarding?.stepOrder.find(
            (stepId) => resolvedOnboarding.steps[stepId]?.kind === 'content',
        ) ?? null
    const firstContentType =
        firstContentStepId != null
            ? (resolvedOnboarding?.steps[firstContentStepId]?.contentType ??
              null)
            : null
    const currentFlowTarget = resolveOnboardingFlowTargetFromUrl(currentUrl)
    const isFirstContentStepPage =
        firstContentType != null && firstContentType === currentFlowTarget
    // The resume overlay renders nothing before the extension tutorial starts or after onboarding completes, so its code loads only in between.
    const shouldLoadOnboardingResumeOverlay =
        onboardingPath?.progress.questionnaire != null &&
        onboardingPath.progress['extension-tutorial-started'] != null &&
        onboardingPath.progress.onboarding_complete == null &&
        hasMemexExtensionInjection()
    const shouldShowActivationIntro =
        onboardingPath?.status === 'in_progress' &&
        onboardingPath.progress['overlay-paused'] == null &&
        onboardingPath.progress.questionnaire != null &&
        onboardingPath.progress['extension-tutorial-started'] != null &&
        onboardingPath.progress.onboarding_complete == null &&
        hasMemexExtensionInjection() &&
        firstContentStepId != null &&
        isFirstContentStepPage &&
        !isGetStartedPage &&
        !useMobileActionBarLayout &&
        !extensionInvalidated &&
        !isTriggerBlocked &&
        pageReadyForStorageOps
    const configuredSidebarMode = (
        sidebarModeSetting?.localConfig as { mode?: 'sideBySide' | 'overlay' }
    )?.mode

    const { logic: viewLogic, state: viewState } = useLogic({
        LogicClass: SidebarViewLogic,
        deps: {
            sidebarLogic: logic,
            mobileActionSidebarBridge: props.services.mobileActionSidebarBridge,
        },
        inputs: {
            defaultSidebarMode: props.defaultSidebarMode,
            configuredSidebarMode,
            showContentLoadingState: props.showContentLoadingState,
            shouldShowActivationIntro,
            useMobileActionBarLayout,
            shouldUseSideBySideMobileBrowserLayout:
                shouldUseLargeScreenMobileBrowserLayout,
            events: props.events,
            phoneShellAdapter: shouldUsePhoneShell
                ? props.phoneShellAdapter
                : undefined,
        },
    })
    const {
        isMoreMenuOpen,
        isSidebarMenuOpen,
        isToolsSheetOpen,
        hasMountedSidebarMenuOverlay,
        hasDismissedActivationIntro,
        dismissedUpdateVersion,
        optimisticSidebarMode,
        suppressSaveDeleteHover,
        isAutoHighlightColorPickerOpen,
        currentPostHasVideo,
    } = viewState
    const {
        ribbonRef,
        setRibbonAddTagsElement,
        setSidebarMenuButtonElement,
        sidebarOverlayId,
    } = viewLogic
    const { ribbonAddTagsElement, sidebarMenuButtonElement } = viewState

    const isTranscribedSocialPost =
        isTranscribedSocialVideoPostType(currentContentEntity?.type) &&
        isSocialVideoPostUrl(currentUrl)
    // Effect: MutationObserver and animation frame on the host page that track whether the current post shows a video.
    useEffect(() => {
        const isTweet = getTweetIdFromUrl(currentUrl) != null
        if (!isTweet && !isTranscribedSocialPost) {
            viewLogic.setCurrentPostHasVideo(false)
            return
        }
        const findCurrentPostVideoElement = isTweet
            ? findCurrentTweetVideoElement
            : findCurrentSocialPostVideoElement

        let animationFrameId: number | null = null
        const updateCurrentPostVideoPresence = () => {
            if (animationFrameId != null) {
                cancelAnimationFrame(animationFrameId)
            }
            animationFrameId = requestAnimationFrame(() => {
                animationFrameId = null
                viewLogic.setCurrentPostHasVideo(
                    findCurrentPostVideoElement({
                        document,
                        pageUrl: currentUrl,
                    }) != null,
                )
            })
        }
        const observer = new MutationObserver(updateCurrentPostVideoPresence)

        updateCurrentPostVideoPresence()
        if (document.body) {
            observer.observe(document.body, {
                childList: true,
                subtree: true,
            })
        }

        return () => {
            observer.disconnect()
            if (animationFrameId != null) {
                cancelAnimationFrame(animationFrameId)
            }
        }
    }, [currentUrl, isTranscribedSocialPost, viewLogic])

    const shouldShowTranscriptAction =
        currentContentEntity?.type === 'youtube' ||
        currentContentEntity?.type === 'youtubeShorts' ||
        currentPostHasVideo ||
        isYoutubeUrl(currentUrl)
    const transcriptReaderContent: ReaderSidebarContent | undefined =
        currentPostHasVideo
            ? {
                  type: isTranscribedSocialPost
                      ? 'social-video-transcript'
                      : 'twitter-video-transcript',
                  sourceUrl: currentUrl,
                  title:
                      currentContentEntity && 'title' in currentContentEntity
                          ? (currentContentEntity.title ?? undefined)
                          : undefined,
              }
            : undefined

    // Effect: window "mousemove" listener that opens the ribbon when the pointer reaches the trigger corner while the activation intro shows.
    useEffect(() => {
        if (
            !shouldShowActivationIntro ||
            hasDismissedActivationIntro ||
            useMobileActionBarLayout
        ) {
            return
        }

        const handlePointerMove = (event: MouseEvent) => {
            viewLogic.handleActivationIntroPointerMove(
                event,
                triggerSize,
                triggerPosition,
            )
        }

        window.addEventListener('mousemove', handlePointerMove)
        return () => {
            window.removeEventListener('mousemove', handlePointerMove)
        }
    }, [
        viewLogic,
        hasDismissedActivationIntro,
        shouldShowActivationIntro,
        triggerPosition,
        triggerSize,
        useMobileActionBarLayout,
    ])

    // Effect: host document "mousedown" listener that closes the ribbon on a click outside it.
    useEffect(() => {
        if (state.mode !== 'ribbon' || useMobileActionBarLayout) {
            return
        }

        const handleMouseDownOutside = (event: MouseEvent) => {
            // The tag picker's Popover uses useOverlay for outside clicks.
            // Let it handle the click so the ribbon stays open when the
            // user clicks inside the picker.
            if (state.isTagPickerOpen) {
                return
            }

            const ribbon = ribbonRef.current
            if (ribbon == null) {
                return
            }

            const path = event.composedPath?.() ?? []
            const target = event.target as Node | null

            const isInsideRibbon =
                (target instanceof Node && ribbon.contains(target)) ||
                path.some(
                    (node) => node instanceof Node && ribbon.contains(node),
                )

            if (isInsideRibbon) {
                return
            }

            const isInsideRibbonOverlay = path.some((node) => {
                if (!(node instanceof Element)) {
                    return false
                }

                return node.getAttribute?.('data-overlay-id') != null
            })

            if (isInsideRibbonOverlay) {
                return
            }

            logic.closeRibbonImmediately()
        }

        const rootNode = ribbonRef.current?.getRootNode()
        const documentToUse =
            rootNode instanceof ShadowRoot
                ? (rootNode.host?.ownerDocument ?? document)
                : document

        documentToUse.addEventListener('mousedown', handleMouseDownOutside)
        return () => {
            documentToUse.removeEventListener(
                'mousedown',
                handleMouseDownOutside,
            )
        }
    }, [
        logic,
        ribbonRef,
        state.isTagPickerOpen,
        state.mode,
        useMobileActionBarLayout,
    ])

    const shouldSuppressActivationProgressCard =
        shouldShowActivationIntro &&
        isFirstContentStepPage &&
        !hasDismissedActivationIntro

    const sidebarMinWidth = SIDEBAR_MIN_WIDTH
    const sidebarWidth = Math.max(
        sidebarMinWidth,
        (sidebarModeSetting?.localConfig as { sidebarWidth?: number })
            ?.sidebarWidth ?? sidebarMinWidth,
    )
    const effectiveWidth = Math.min(
        state.width ?? props.initialWidth ?? sidebarWidth,
        props.maxWidth ?? Infinity,
    )
    const sidebarMode = resolveSidebarMode({
        shouldUseSideBySideMobileBrowserLayout,
        useMobileActionBarLayout,
        optimisticSidebarMode,
        defaultSidebarMode: props.defaultSidebarMode,
        configuredSidebarMode,
    })
    const displayMode: 'overlay' | 'sidepanel' =
        sidebarMode === 'sideBySide' ? 'sidepanel' : 'overlay'
    const shouldForceTwitterOverlay = isTwitterTimelineHost()
    const isFloating =
        state.isFloating && !useMobileActionBarLayout && !isObsidianHost
    const effectiveDisplayMode: 'overlay' | 'sidepanel' =
        shouldUseSideBySideMobileBrowserLayout
            ? 'sidepanel'
            : isFloating ||
                useMobileActionBarLayout ||
                shouldForceTwitterOverlay
              ? 'overlay'
              : displayMode
    const isContentViewerRoute = pageLocation.isContentViewerRoute
    const shouldUseDocumentFlowSidepanel =
        props.useDocumentFlowSidepanel === true &&
        effectiveDisplayMode === 'sidepanel' &&
        !useMobileActionBarLayout &&
        !isObsidianHost
    const shouldPreventReaderSidebarEscapeClose = shouldUseDocumentFlowSidepanel

    const hasTags =
        currentContentEntity?.tag_ids && currentContentEntity.tag_ids.length > 0
    const noteCount = currentPageNotes.noteCount
    const hasNotes = noteCount > 0
    const tagCount = currentContentEntity?.tag_ids?.length ?? 0
    const tagsCountLabel = tagCount > 99 ? '99+' : `${tagCount}`
    const isAutoTagging =
        hasActiveLibraryAutoTaggingRules &&
        autoTaggingProcessing?.overallStatus !== 'failed' &&
        (autoTaggingProcessing?.autoTaggingStatus === 'pending' ||
            autoTaggingProcessing?.autoTaggingStatus === 'running')
    const isSaved =
        isOptimisticallySaved ||
        (currentContentEntity != null &&
            currentContentEntity.unsaved !== true) ||
        hasTags ||
        currentPageNotes.personalCount > 0
    const isMobileShareSavedPage =
        isMobileBrowser &&
        normalizeComparableUrl(props.mobileBrowserNavigation?.savedUrl) ===
            normalizeComparableUrl(pageLocation.pageHref)
    const isPageSaved = isSaved || isMobileShareSavedPage
    const isDeletePendingForCurrentPage =
        currentContentEntity?.id != null &&
        pendingDeleteContentEntityId === currentContentEntity.id
    const isPageScopedActionDisabled = !pageReadyForStorageOps
    const getTooltip = (
        label: string,
        shortcutId?: ShortcutActionId,
        bottomLine?: ReactNode,
    ) => {
        if (shouldHideActionBarTooltips) {
            return undefined
        }

        const shortcutKeys = getActionShortcutKeys(
            shortcutsSettings,
            shortcutId,
        )
        if (shortcutKeys == null && bottomLine == null) {
            return label
        }

        return (
            <span className={cn('flex flex-col gap-1 items-center', undefined)}>
                <span>{label}</span>
                {shortcutKeys != null ? (
                    <span
                        className={cn(
                            'inline-flex items-center gap-1.5',
                            undefined,
                        )}
                    >
                        <KeyDisplay keys={shortcutKeys} />
                    </span>
                ) : null}
                {bottomLine}
            </span>
        )
    }
    const getStaticTooltip = (label: string) =>
        shouldHideActionBarTooltips ? undefined : label
    const getAutoHighlightToggleTooltip = () => {
        if (shouldHideActionBarTooltips) {
            return undefined
        }

        const action = shortcutsSettings?.actions.find(
            (shortcutAction) => shortcutAction.id === 'createHighlight',
        )
        if (!action?.config.enabled) {
            return 'Deactivate auto-highlighter'
        }

        const keys = action.config.shortcut
        return (
            <span className={cn('flex flex-col gap-1 items-center', undefined)}>
                <span>Deactivate auto-highlighter</span>
                <span
                    className={cn(
                        'inline-flex items-center gap-1.5',
                        undefined,
                    )}
                >
                    <KeyDisplay keys={[...keys, keys[keys.length - 1]]} />
                </span>
            </span>
        )
    }
    // Effect: document "keydown" listener that cancels the page delete on Escape while its confirmation shows.
    useEffect(() => {
        if (!showDeletePageConfirmation) {
            return
        }

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                logic.cancelPageDelete()
            }
        }

        document.addEventListener('keydown', handleKeyDown)
        return () => document.removeEventListener('keydown', handleKeyDown)
    }, [logic, showDeletePageConfirmation])

    const getSearchTooltip = () =>
        getTooltip(
            'Search',
            'search',
            <span className={cn('inline-flex items-center gap-1.5', undefined)}>
                <span>+</span>
                <KeyDisplay keys={['Shift']} />
                <span>for dashboard</span>
            </span>,
        )
    const getAskTooltip = () =>
        getTooltip(
            'Ask',
            'askAi',
            <span className={cn('inline-flex items-center gap-1.5', undefined)}>
                <span>+</span>
                <KeyDisplay keys={['Shift']} />
                <span>for custom prompt</span>
            </span>,
        )
    const actionBarTooltipPlacement: Placement =
        state.mode === 'sidebar'
            ? 'left'
            : triggerPosition === 'top'
              ? 'bottom'
              : 'top'
    const shouldShowSaveDeleteAffordance =
        isPageSaved &&
        !isDeletePendingForCurrentPage &&
        !suppressSaveDeleteHover

    const buttonConfigs: ActionRibbonButtonConfig[] = [
        {
            id: 'savePage',
            icon: isDeletePendingForCurrentPage ? Trash2Icon : HeartIcon,
            iconFilled: !isDeletePendingForCurrentPage && isPageSaved,
            hoverIcon: shouldShowSaveDeleteAffordance ? Trash2Icon : undefined,
            hoverLabel: shouldShowSaveDeleteAffordance ? 'Delete' : undefined,
            hoverIconColor: shouldShowSaveDeleteAffordance
                ? 'error'
                : undefined,
            sharedFooterIcon: shouldShowSaveDeleteAffordance
                ? Trash2Icon
                : undefined,
            sharedFooterAriaLabel: shouldShowSaveDeleteAffordance
                ? 'Delete'
                : undefined,
            sharedFooterTooltip: shouldShowSaveDeleteAffordance
                ? getTooltip('Delete', 'savePage')
                : undefined,
            hideSharedFooterLabel: shouldShowSaveDeleteAffordance,
            label: isDeletePendingForCurrentPage
                ? 'Delete'
                : isPageSaved
                  ? 'Saved'
                  : 'Save',
            ariaLabel:
                !isDeletePendingForCurrentPage && !isPageSaved
                    ? 'Save Page'
                    : undefined,
            tooltip: getTooltip(
                isDeletePendingForCurrentPage
                    ? 'Delete'
                    : isPageSaved
                      ? 'Saved'
                      : 'Save Page',
                'savePage',
                !isDeletePendingForCurrentPage && !isPageSaved ? (
                    <span
                        className={cn(
                            'inline-flex items-center gap-1.5',
                            undefined,
                        )}
                    >
                        <span>+</span>
                        <KeyDisplay keys={['Shift']} />
                        <span>for all open tabs</span>
                    </span>
                ) : undefined,
            ),
            tooltipPlacement: actionBarTooltipPlacement,
            isDisabled: isPageScopedActionDisabled,
            onMouseLeave: () => viewLogic.setSuppressSaveDeleteHover(false),
            onClick: (event) =>
                viewLogic.handleSavePageClick({
                    shiftKey: event.shiftKey,
                    isPageSaved,
                    isDeletePendingForCurrentPage,
                }),
            iconColor: isDeletePendingForCurrentPage
                ? 'error'
                : isPageSaved
                  ? 'brand'
                  : undefined,
        },
        {
            id: 'addTags',
            icon: HashIcon,
            ribbonIconNode: isAutoTagging ? (
                <LoadingIndicator />
            ) : tagCount > 0 ? (
                <span
                    aria-hidden="true"
                    className={cn(
                        'inline-flex items-center justify-center min-w-5.5 h-5.5 py-0 px-1 box-border',
                        undefined,
                    )}
                >
                    {tagsCountLabel}
                </span>
            ) : undefined,
            label: 'Tags',
            ariaLabel: 'Add Tags',
            iconColor: hasTags ? 'brand' : undefined,
            tooltip: getTooltip(
                isAutoTagging ? 'Auto-tagging this page…' : 'Add tags to page',
                'addTag',
                <span
                    className={cn(
                        'inline-flex items-center gap-1.5',
                        undefined,
                    )}
                >
                    <span>+</span>
                    <KeyDisplay keys={['Shift']} />
                    <span>for auto-tagging rules</span>
                </span>,
            ),
            tooltipPlacement: actionBarTooltipPlacement,
            isDisabled: isPageScopedActionDisabled,
            onClick: (event) =>
                viewLogic.openTagPickerFromFooter(event.shiftKey),
            active: state.isTagPickerOpen,
        },
        {
            id: 'search',
            icon: SearchIcon,
            label: 'Search',
            tooltip: getSearchTooltip(),
            tooltipPlacement: actionBarTooltipPlacement,
            onClick: (event) => viewLogic.openSearchFromFooter(event.shiftKey),
            tab: 'search',
        },
        {
            id: 'ask',
            icon: BotIcon,
            label: 'Ask',
            tooltip: getAskTooltip(),
            tooltipPlacement: actionBarTooltipPlacement,
            onClick: (event) => viewLogic.openAskFromFooter(event.shiftKey),
            tab: 'agent-chat',
        },
        ...(shouldShowTranscriptAction
            ? [
                  {
                      id: 'transcript',
                      icon: AudioLinesIcon,
                      label: 'Transcript',
                      tooltip: getStaticTooltip('Transcript'),
                      tooltipPlacement: actionBarTooltipPlacement,
                      isDisabled: isPageScopedActionDisabled,
                      onClick: () =>
                          viewLogic.openReaderFromFooter(
                              transcriptReaderContent,
                          ),
                      tab: 'reader',
                  } satisfies ActionRibbonButtonConfig,
              ]
            : []),
        {
            id: 'notes',
            icon: CommentIcon,
            iconFilled: hasNotes,
            iconNode: hasNotes ? (
                <SharedBadge variant="outline" aria-hidden="true">
                    {currentPageNotes.totalLabel}
                </SharedBadge>
            ) : undefined,
            label: 'Notes',
            ariaLabel: hasNotes ? `Notes (${noteCount})` : undefined,
            tooltip: getTooltip('Show notes', 'showNotes'),
            tooltipPlacement: actionBarTooltipPlacement,
            isDisabled: isPageScopedActionDisabled,
            onClick: viewLogic.openNotesFromFooter,
            tab: 'notes',
        },
        ...(!isContentViewerRoute
            ? [
                  {
                      id: 'blockSite',
                      icon: BanIcon,
                      label: '',
                      ariaLabel: 'Block this site',
                      tooltip: getStaticTooltip('Block this site'),
                      tooltipPlacement: actionBarTooltipPlacement,
                      onClick: () =>
                          props.events.emitDetached({
                              type: 'sidebarOpen',
                              route: 'settings',
                              settingsSearchQuery: 'blocklist',
                          }),
                  } satisfies ActionRibbonButtonConfig,
              ]
            : []),
        {
            id: 'settings',
            icon: SettingsIcon,
            label: '',
            ariaLabel: 'Settings & help',
            tooltip: getStaticTooltip('Settings & help'),
            tooltipPlacement: actionBarTooltipPlacement,
            onClick: (event) => {
                event.stopPropagation()
                viewLogic.toggleSidebarMenu()
            },
            active: isSidebarMenuOpen,
        },
        {
            id: 'hide',
            icon: XIcon,
            label: '',
            ariaLabel: 'Hide Memex for this session',
            tooltip: getStaticTooltip('Hide Memex for this session'),
            tooltipPlacement: actionBarTooltipPlacement,
            onClick: viewLogic.hideForSession,
            excludedContexts: ['sidebar'],
        },
        ...(isMobile
            ? [
                  {
                      id: 'more',
                      icon: (state.mode === 'sidebar'
                          ? ChevronDownIcon
                          : ChevronUpIcon) as IconSource,
                      label: 'More',
                      tooltip: getStaticTooltip('More options'),
                      tooltipPlacement: actionBarTooltipPlacement,
                      onClick: (e: ReactMouseEvent) => {
                          e.stopPropagation()
                          viewLogic.toggleMoreMenuOrCloseSidebar()
                      },
                      active: isMoreMenuOpen || state.mode === 'sidebar',
                  } satisfies ActionRibbonButtonConfig,
              ]
            : []),
    ]

    const moreButtonConfigs: ButtonConfig[] = [
        {
            icon: SettingsIcon,
            label: 'Open Settings',
            tooltip: 'Open Settings',
            onClick: () => {
                viewLogic.openSettingsFromMenu()
            },
            tab: 'settings',
        },
    ]
    const autoHighlightToggleTooltip = getAutoHighlightToggleTooltip()
    const autoHighlightToggleSwitch = (
        <ToggleSwitch
            checked
            aria-label="Deactivate auto-highlighter"
            onClick={(event) => event.stopPropagation()}
            onCheckedChange={() => logic.toggleAutoHighlightMode()}
        />
    )
    const autoHighlightRibbonControl = (
        <div
            className={'inline-flex items-center justify-between gap-3 min-h-8'}
        >
            <HighlightColorPicker
                colors={highlightColorsArray}
                selectedColorId={defaultHighlightColorId}
                isOpen={isAutoHighlightColorPickerOpen}
                onToggle={() => viewLogic.toggleAutoHighlightColorPicker()}
                onClose={() => viewLogic.setAutoHighlightColorPickerOpen(false)}
                onSelectColor={viewLogic.selectAutoHighlightColor}
                portalRoot={props.portalRoot}
                overlayId="auto-highlight-color-picker"
                swatchSizePx={16}
            />
            <span
                className={
                    'text-foreground text-sm font-medium  whitespace-nowrap'
                }
            >
                Auto-Highlighter
            </span>
            {autoHighlightToggleTooltip == null ? (
                autoHighlightToggleSwitch
            ) : (
                <LazyTooltip
                    render={autoHighlightToggleSwitch}
                    portalContainer={props.portalRoot}
                    placement={actionBarTooltipPlacement}
                    sideOffset={ACTION_BAR_TOOLTIP_OFFSET_PX}
                    content={autoHighlightToggleTooltip}
                />
            )}
        </div>
    )
    // Register sidebars with the shared Escape stack so active editors and
    // higher-priority overlays keep first claim on the key. On a phone the
    // route and tag picker sheets register themselves; a second entry for the
    // sidebar would sit above them, and the sheets would ignore taps outside,
    // swipes and Escape.
    // Effect: registration in the global overlay Escape stack while the sidebar is open.
    useEffect(() => {
        if (
            state.mode === 'sidebar' &&
            !shouldPreventReaderSidebarEscapeClose &&
            !shouldUsePhoneShell
        ) {
            const id = sidebarOverlayId
            globalLogic.registerOverlay({
                id,
                close: viewLogic.closeSidebarOverlay,
            })
            return () => {
                globalLogic.unregisterOverlay(id)
            }
        }
    }, [
        state.mode,
        shouldPreventReaderSidebarEscapeClose,
        shouldUsePhoneShell,
        globalLogic,
        viewLogic,
        sidebarOverlayId,
    ])

    const currentThemePreference = colorThemePreference ?? 'system'

    const setThemePreference = (preference: ThemePreferenceOption) => {
        void props.globalLogic.setColorThemePreference(preference)
    }

    const popoverOverlay = useOverlay({
        kind: 'popover',
        documentSurface: 'injected',
        isOpen: isMoreMenuOpen,
        onClose: () => viewLogic.setMoreMenuOpen(false),
        targetRef: sidebarMenuButtonElement,
        placement: triggerPosition === 'top' ? 'bottom-end' : 'top-end',
        zIndex: 10002,
        portalContainer: props.portalRoot,
    })

    const renderOverlay = () => {
        if (isObsidianHost) {
            return null
        }

        if (
            props.useDocumentFlowSidepanel &&
            (state.mode === 'default' || state.mode === 'ribbon')
        ) {
            return (
                <GlassButton
                    aria-label="Open sidebar"
                    className="fixed top-2 right-2 z-40"
                    size="icon"
                    onClick={() => logic.setMode('sidebar')}
                >
                    <PanelLeftIcon />
                </GlassButton>
            )
        }

        if (showPermissionRequest) {
            return (
                <div
                    className={cn(
                        `pointer-events-auto fixed right-2.5 bg-background border  p-4   w-70 z-10001 flex flex-col gap-2.5 ${triggerPosition === 'top' ? 'top-2.5' : 'bottom-2.5'}`,
                        undefined,
                    )}
                >
                    <span className={cn('pr-4', undefined)}>
                        Step 2: Grant Permission
                    </span>
                    <div>
                        To enable automatic re-injection after updates, Memex
                        needs permission to access websites.
                    </div>
                    <div className={'flex gap-2 mt-1'}>
                        <ButtonComponent
                            variant="outline"
                            onClick={() =>
                                globalLogic.setPermissionRequestVisible(false)
                            }
                            size={'sm'}
                        >
                            {'Not now'}
                        </ButtonComponent>
                        <ButtonComponent
                            variant="default"
                            onClick={() => logic.grantAutoUpdatePermission()}
                            size={'sm'}
                        >
                            {'Grant Permission'}
                        </ButtonComponent>
                    </div>
                </div>
            )
        }

        if (
            (state.mode === 'hidden' && useTabletActionRibbon) ||
            state.mode === 'default'
        ) {
            if (
                state.mode === 'default' &&
                (isMobile || isMobileBrowser || isGetStartedPage)
            ) {
                return null
            }
            if (
                !extensionInvalidated &&
                (isTriggerBlocked ||
                    loadState !== 'success' ||
                    !shouldRenderDefaultInjection)
            ) {
                return null
            }
            return (
                <SidebarTrigger
                    triggerPosition={triggerPosition}
                    triggerSize={triggerSize}
                    openActionRibbon={viewLogic.openActionRibbon}
                    notes={currentPageNotes}
                    isPageSaved={isPageSaved}
                />
            )
        }

        if (
            extensionInvalidated &&
            dismissedUpdateVersion !== updateVersion &&
            (state.mode === 'ribbon' || state.mode === 'sidebar')
        ) {
            return (
                <div
                    className={cn(
                        `pointer-events-auto fixed right-2.5 bg-background border  p-4   w-70 z-10001 flex flex-col gap-2.5 ${triggerPosition === 'top' ? 'top-2.5' : 'bottom-2.5'}`,
                        undefined,
                    )}
                >
                    <RoundCloseButton
                        size="icon-sm"
                        variant="ghost"
                        aria-label="Close update notice"
                        onClick={() =>
                            viewLogic.dismissUpdateVersion(updateVersion)
                        }
                        className={cn(
                            'absolute top-2 right-2 size-7',
                            undefined,
                        )}
                    >
                        <XIcon />
                    </RoundCloseButton>
                    <span className={cn('pr-4', undefined)}>
                        Memex updated to v{updateVersion}
                    </span>
                    <div>
                        To use it you have to reload this tab, or enable
                        auto-update.
                    </div>
                    <div className={'flex gap-2 mt-1'}>
                        <ButtonComponent
                            variant="outline"
                            onClick={() => window.location.reload()}
                            size={'sm'}
                        >
                            {'Reload'}
                        </ButtonComponent>
                        <ButtonComponent
                            variant="default"
                            onClick={() => void logic.enableAutoMode()}
                            size={'sm'}
                        >
                            {'Enable Auto Mode'}
                        </ButtonComponent>
                    </div>
                </div>
            )
        }

        if (!shouldRenderDefaultInjection) {
            return null
        }

        if (
            state.mode !== 'hidden' &&
            state.mode === 'ribbon' &&
            !useMobileActionBarLayout
        ) {
            if (isGetStartedPage) {
                return null
            }

            const availableRibbonConfigs = new Map(
                buttonConfigs
                    .filter(
                        (config) =>
                            !config.excludedContexts?.includes('ribbon'),
                    )
                    .map((config) => [config.id, config]),
            )
            const ribbonConfigs = state.isAutoHighlightActive
                ? []
                : actionRibbonOrder.flatMap((id) => {
                      const config = availableRibbonConfigs.get(id)
                      return config == null ? [] : [config]
                  })
            const visibleRibbonOrder = ribbonConfigs.map((config) => config.id)

            return (
                <div
                    ref={ribbonRef}
                    data-testid="sidebar-ribbon"
                    onMouseEnter={viewLogic.handleRibbonMouseEnter}
                    onMouseLeave={viewLogic.handleRibbonMouseLeave}
                    className={cn(
                        'pointer-events-auto fixed right-0 z-1001 isolate m-0 box-border flex flex-row gap-1 p-2',
                        'before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:origin-right before:border-l before:border-border before:bg-background',
                        'motion-safe:before:transition-transform motion-safe:before:duration-200 motion-safe:before:ease-out motion-safe:starting:before:scale-x-0',
                        'motion-safe:*:transition-opacity motion-safe:*:delay-75 motion-safe:*:duration-150 motion-safe:*:ease-out motion-safe:*:starting:opacity-0',
                        triggerPosition === 'bottom'
                            ? 'bottom-0 before:rounded-tl-xl before:border-t'
                            : 'top-0 before:rounded-bl-xl before:border-b',
                    )}
                >
                    {state.isAutoHighlightActive ? (
                        <div className={'flex items-center px-4 py-0 '}>
                            {autoHighlightRibbonControl}
                        </div>
                    ) : null}
                    {ribbonConfigs.map((config, index) => (
                        <div
                            key={config.id}
                            data-action-ribbon-id={config.id}
                            aria-roledescription="draggable action"
                            onPointerDown={(event) =>
                                logic.pointerDownActionRibbonItem(
                                    event,
                                    config.id,
                                    actionRibbonOrder,
                                    visibleRibbonOrder,
                                )
                            }
                            onPointerMove={logic.pointerMoveActionRibbonItem}
                            onPointerUp={logic.endActionRibbonItemPointer}
                            onPointerCancel={logic.endActionRibbonItemPointer}
                            className="flex list-none cursor-grab touch-none active:cursor-grabbing"
                        >
                            <div>
                                <LazyTooltip
                                    render={<span className="flex" />}
                                    portalContainer={props.portalRoot}
                                    placement={config.tooltipPlacement ?? 'top'}
                                    sideOffset={ACTION_BAR_TOOLTIP_OFFSET_PX}
                                    content={config.tooltip}
                                >
                                    <ButtonComponent
                                        variant="ghost"
                                        size={'sm'}
                                        onClick={(e) =>
                                            logic.clickActionRibbonButton(
                                                e,
                                                config.onClick,
                                            )
                                        }
                                        onMouseLeave={config.onMouseLeave}
                                        aria-label={
                                            config.ariaLabel ?? config.label
                                        }
                                        disabled={config.isDisabled}
                                        aria-pressed={
                                            state.mode === 'sidebar' &&
                                            isButtonSelected(config, state)
                                        }
                                        ref={
                                            config.id === 'addTags'
                                                ? setRibbonAddTagsElement
                                                : config.label === 'More' ||
                                                    config.icon ===
                                                        SettingsIcon ||
                                                    config.icon === EllipsisIcon
                                                  ? setSidebarMenuButtonElement
                                                  : undefined
                                        }
                                    >
                                        {config.ribbonIconNode}
                                        {config.hoverIcon != null ? (
                                            <span className={hoverSwap}>
                                                <SourceIcon
                                                    icon={config.icon}
                                                    size="16px"
                                                    filled={config.iconFilled}
                                                />
                                                <span
                                                    className={
                                                        'inline-flex items-center justify-center'
                                                    }
                                                    data-ribbon-hover-state="hover"
                                                >
                                                    <SourceIcon
                                                        icon={config.hoverIcon}
                                                        size="16px"
                                                    />
                                                </span>
                                            </span>
                                        ) : (
                                            (config.iconNode ?? (
                                                <SourceIcon
                                                    icon={config.icon}
                                                    size="16px"
                                                    filled={config.iconFilled}
                                                />
                                            ))
                                        )}
                                        {config.badgeCount != null ? (
                                            <ButtonLabelWithOptionalBadge
                                                label={config.label}
                                                badgeCount={config.badgeCount}
                                            />
                                        ) : config.hoverLabel != null ? (
                                            <span className={hoverSwap}>
                                                <span>{config.label}</span>
                                                <span
                                                    className="inline-flex items-center justify-center"
                                                    data-ribbon-hover-state="hover"
                                                >
                                                    {config.hoverLabel}
                                                </span>
                                            </span>
                                        ) : (
                                            config.label
                                        )}
                                    </ButtonComponent>
                                </LazyTooltip>
                                {config.label === 'More' && isMoreMenuOpen && (
                                    <Popover
                                        {...popoverOverlay.rootProps}
                                        modal={false}
                                    >
                                        <PopoverPopup
                                            anchor={sidebarMenuButtonElement}
                                            {...popoverOverlay.positionProps}
                                            portalProps={
                                                popoverOverlay.portalProps
                                            }
                                            {...popoverOverlay.popupProps}
                                            {...popoverOverlay.focusProps}
                                            className={cn(
                                                'min-w-45 flex flex-col',
                                                undefined,
                                            )}
                                        >
                                            <div
                                                className={
                                                    'flex justify-center pb-1.5 mb-1.5 border-b '
                                                }
                                            >
                                                <ThemePreferenceSwitch
                                                    value={
                                                        currentThemePreference
                                                    }
                                                    onValueChange={
                                                        setThemePreference
                                                    }
                                                    className={'w-full'}
                                                />
                                            </div>
                                            {moreButtonConfigs.map(
                                                (moreConfig) => (
                                                    <ButtonComponent
                                                        key={moreConfig.label}
                                                        variant="ghost"
                                                        size={'sm'}
                                                        onClick={(e) => {
                                                            e.stopPropagation()
                                                            moreConfig.onClick(
                                                                e,
                                                            )
                                                        }}
                                                        aria-pressed={
                                                            moreConfig.tab !=
                                                                null &&
                                                            moreConfig.tab ===
                                                                state.tab
                                                        }
                                                    >
                                                        <SourceIcon
                                                            icon={
                                                                moreConfig.icon
                                                            }
                                                            size="16px"
                                                            filled={
                                                                moreConfig.iconFilled
                                                            }
                                                            className={
                                                                moreConfig.icon ===
                                                                    CommentIcon &&
                                                                moreConfig.iconFilled
                                                                    ? 'fill-current/30'
                                                                    : undefined
                                                            }
                                                        />
                                                        {moreConfig.label}
                                                    </ButtonComponent>
                                                ),
                                            )}
                                        </PopoverPopup>
                                    </Popover>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            )
        }
        return null
    }

    const renderDeletePageConfirmation = () => (
        <ConfirmationDialogView
            open={showDeletePageConfirmation}
            title="Delete page and all notes"
            description="This action is irreversible. Are you sure?"
            confirmLabel="Delete"
            pending={deletePageState === 'running'}
            pendingLabel="Deleting..."
            onConfirm={() => void logic.confirmPageDelete()}
            onCancel={() => logic.cancelPageDelete()}
            documentSurface="injected"
            portalRoot={props.portalRoot}
            zIndex={2147483647}
        />
    )

    const shouldPreloadDashboard =
        useMobileActionBarLayout || state.isDashboardRuntimePreloaded

    const isTagPickerSidebarOpen =
        useMobileActionBarLayout && state.isTagPickerOpen
    const isSidebarOpen = state.mode === 'sidebar' || isTagPickerSidebarOpen
    const isStandardSidebarOpen =
        state.mode === 'sidebar' && !isTagPickerSidebarOpen
    // The phone in-app browser renders its sheets inside the runtime's shadow root, where its styles live.
    const mobileTagPickerPortalContainer = isMobileBrowserPhoneShell
        ? (props.portalRoot ?? null)
        : typeof document === 'undefined'
          ? null
          : document.body
    const phoneShellPortalContainer =
        props.portalRoot ?? mobileTagPickerPortalContainer
    const isDocumentFlowSidepanel =
        shouldUseDocumentFlowSidepanel && isStandardSidebarOpen
    const canToggleInPageDisplayMode = !isObsidianHost
    // Where the sidebar can float, one menu picks among all three layouts.
    const canPickLayout = state.canFloat && !useMobileActionBarLayout
    const isMobileBrowserSidebarHidden =
        isMobileBrowser && state.mode === 'hidden'
    const shouldRenderMobileBrowserTopBar =
        isMobileBrowser &&
        props.mobileBrowserNavigation != null &&
        !isObsidianHost &&
        !isGetStartedPage &&
        !extensionInvalidated
    const mobileBrowserTopBarTitle =
        (
            currentContentEntity as { title?: string | null } | undefined
        )?.title?.trim() ||
        pageLocation.documentTitle.trim() ||
        'Web page'
    const effectivePhoneShellAdapter: PhoneShellHostAdapter | null =
        !shouldUsePhoneShell
            ? null
            : (props.phoneShellAdapter ?? {
                  title: mobileBrowserTopBarTitle,
                  canGoBack: true,
                  onBack: () => {
                      props.mobileBrowserNavigation?.onBack()
                  },
                  actionIds: MOBILE_BROWSER_PHONE_SHELL_ACTION_IDS,
                  defaultSearchScope: 'page',
                  barsPlacement: shouldRenderMobileBrowserTopBar
                      ? 'shell'
                      : 'none',
              })
    const shouldRenderPhoneShellBars =
        effectivePhoneShellAdapter != null &&
        (effectivePhoneShellAdapter.barsPlacement ?? 'shell') !== 'none'
    const { MemexMenuContent, MemexMenuOverlay, preloadAccountMenu } =
        props.uiCapabilities.accountMenu
    const canOpenAccountMenuPopup =
        !useMobileActionBarLayout &&
        (state.mode === 'sidebar' ||
            state.mode === 'ribbon' ||
            useTabletActionRibbon)
    // Effect: warm the account menu module for the current layout.
    useEffect(() => {
        if (shouldRenderPhoneShellBars) void preloadAccountMenu('sheet')
        else if (canOpenAccountMenuPopup) void preloadAccountMenu('popup')
    }, [
        shouldRenderPhoneShellBars,
        canOpenAccountMenuPopup,
        preloadAccountMenu,
    ])
    const shouldShowMobileActionBarRail =
        shouldRenderMobileBrowserTopBar &&
        useMobileActionBarLayout &&
        !shouldUseSideBySideMobileBrowserLayout &&
        !shouldUsePhoneShell &&
        !isMobileBrowserSidebarHidden
    const shouldSyncMobileActionSidebarVisible =
        shouldUseSideBySideMobileBrowserLayout
            ? !isMobileBrowserSidebarHidden
            : shouldShowMobileActionBarRail
    const { mobileActionSidebarBridge } = props.services
    // Effect: native bridge message that keeps the mobile app's action sidebar visibility in step.
    useEffect(() => {
        if (!isMobileBrowser) {
            return
        }

        mobileActionSidebarBridge.postVisibility(
            shouldSyncMobileActionSidebarVisible,
        )
    }, [
        isMobileBrowser,
        shouldSyncMobileActionSidebarVisible,
        mobileActionSidebarBridge,
    ])

    // The surfaces below that render, as their render conditions say.
    const isPanelSurfaceVisible =
        isSidebarOpen ||
        isToolsSheetOpen ||
        (isSidebarMenuOpen &&
            (shouldUsePhoneShell ||
                (!useMobileActionBarLayout &&
                    (state.mode === 'ribbon' || useTabletActionRibbon) &&
                    sidebarMenuButtonElement != null))) ||
        (state.isTagPickerOpen &&
            !useMobileActionBarLayout &&
            (state.tagPickerTargetElement ??
                (state.mode === 'ribbon' ? ribbonAddTagsElement : null)) !=
                null) ||
        state.isAutoTaggingManagerOpen ||
        showDeletePageConfirmation
    const { onPanelVisibilityChange, onMobileUiReady } = props
    // Effect: reports to the host's native panel (mobile sidebar view) whether a sidebar surface shows and its width.
    useEffect(() => {
        onPanelVisibilityChange?.({
            isVisible: isPanelSurfaceVisible,
            widthPx: effectiveWidth,
        })
    }, [onPanelVisibilityChange, isPanelSurfaceVisible, effectiveWidth])

    // Effect: animation frame that reports the mobile browser UI as ready once the top bar is painted.
    useEffect(() => {
        if (!shouldRenderMobileBrowserTopBar) {
            return
        }

        const animationFrameId = window.requestAnimationFrame(() => {
            onMobileUiReady?.()
        })

        return () => {
            window.cancelAnimationFrame(animationFrameId)
        }
    }, [onMobileUiReady, shouldRenderMobileBrowserTopBar])

    // Effect: host page body styles and window "resize" listeners that make room for the mobile browser top bar.
    useEffect(() => {
        // The phone header and footer float over the page, so it keeps its own layout.
        if (!shouldRenderMobileBrowserTopBar || shouldUsePhoneShell) {
            return
        }

        const body = document.body
        const previousPosition = snapshotInlineStyle(body, 'position')
        const previousTop = snapshotInlineStyle(body, 'top')
        const previousTransformOrigin = snapshotInlineStyle(
            body,
            'transform-origin',
        )
        const previousTransform = snapshotInlineStyle(body, 'transform')

        const applyBodyLayout = () => {
            const currentViewportWidth =
                window.visualViewport?.width ?? viewportWidth
            body.style.setProperty('position', 'relative', 'important')
            body.style.setProperty(
                'top',
                `${MOBILE_BROWSER_HEADER_HEIGHT_PX}px`,
                'important',
            )
            body.style.setProperty('transform-origin', 'left top', 'important')
            body.style.setProperty(
                'transform',
                `scale(${resolveMobileBrowserPageScale(
                    currentViewportWidth,
                    shouldShowMobileActionBarRail
                        ? MOBILE_DASHBOARD_ACTION_BAR_WIDTH
                        : 0,
                )})`,
                'important',
            )
        }

        applyBodyLayout()
        window.addEventListener('resize', applyBodyLayout)
        window.visualViewport?.addEventListener('resize', applyBodyLayout)

        return () => {
            window.removeEventListener('resize', applyBodyLayout)
            window.visualViewport?.removeEventListener(
                'resize',
                applyBodyLayout,
            )
            restoreInlineStyle(body, 'position', previousPosition)
            restoreInlineStyle(body, 'top', previousTop)
            restoreInlineStyle(
                body,
                'transform-origin',
                previousTransformOrigin,
            )
            restoreInlineStyle(body, 'transform', previousTransform)
        }
    }, [
        shouldRenderMobileBrowserTopBar,
        shouldShowMobileActionBarRail,
        shouldUsePhoneShell,
        viewportWidth,
    ])

    // Effect: host page layout and the X timeline scroll position, kept in step with the sidebar's display mode and width.
    useLayoutEffect(() => {
        const twitterTimelineScrollAnchor = captureTwitterTimelineScrollAnchor()
        logic.updateHostLayout(effectiveDisplayMode, effectiveWidth)
        return scheduleTwitterTimelineScrollAnchorRestore(
            twitterTimelineScrollAnchor,
        )
    }, [
        logic,
        effectiveDisplayMode,
        // oxlint-disable-next-line react/exhaustive-effect-dependencies -- a change of mode or of the open sidebar moves the page
        isStandardSidebarOpen,
        effectiveWidth,
        state.mode,
    ])

    const prevSidebarOpen = viewState.previousSidebarOpen
    const shouldAnimateSidebar =
        prevSidebarOpen !== null && prevSidebarOpen !== isSidebarOpen
    let sidebarOverlayZIndex: number | undefined
    if (effectiveDisplayMode === 'overlay' && !isObsidianHost) {
        const overlayIds = globalState.overlayIds
        sidebarOverlayZIndex = getOverlayStackZIndex(
            overlayIds.indexOf(sidebarOverlayId),
            overlayIds.length,
        )
    }

    const dashboardInitialRoute =
        state.mode === 'sidebar'
            ? getDashboardInitialRouteForSidebarState(
                  state.tab,
                  state.queryMode,
              )
            : undefined

    // The mobile action bar rail is the Dashboard's own action bar, so it mounts while the rail shows.
    const shouldRenderDashboard =
        viewState.hasMountedDashboard ||
        (shouldShowMobileActionBarRail &&
            props.showContentLoadingState !== true)

    const sidebarContent = (
        <div
            className={'flex-1 min-h-0 relative isolate overflow-hidden'}
            aria-busy={props.showContentLoadingState === true}
        >
            {shouldRenderDashboard && (
                <Suspense
                    fallback={
                        <div
                            className={
                                'absolute inset-0 grid place-items-center'
                            }
                            role="status"
                            aria-label="Loading"
                        >
                            <LoadingIndicator />
                        </div>
                    }
                >
                    <SidebarDashboard
                        {...props}
                        context="sidebar"
                        previewViewportWidth={
                            isFloating
                                ? FLOATING_SIDEBAR_WIDTH_PX
                                : effectiveWidth
                        }
                        previewViewportHeight={viewportHeight}
                        forceMobile={useMobileActionBarLayout}
                        initialRouteBehavior={
                            useMobileActionBarLayout
                                ? 'actionBarOnly'
                                : 'default'
                        }
                        onSidebarRouteActivated={
                            viewLogic.handleDashboardSidebarRouteActivated
                        }
                        onSidebarRouteClosed={
                            viewLogic.handleDashboardSidebarRouteClosed
                        }
                        isSidebarRouteVisible={
                            useMobileActionBarLayout
                                ? isStandardSidebarOpen
                                : true
                        }
                        isSidebarRouteActivityVisible={isStandardSidebarOpen}
                        hideActionBar={shouldUsePhoneShell || isFloating}
                        defaultSearchContentScope={
                            effectivePhoneShellAdapter?.defaultSearchScope
                        }
                        initialRoute={dashboardInitialRoute}
                        initialEventBatch={state.initialDashboardEventBatch}
                        onOpenDashboard={logic.openDashboard}
                        portalRoot={props.portalRoot}
                        sidebarShellState={{
                            canToggleSideBySide:
                                canToggleInPageDisplayMode && !canPickLayout,
                            canCloseSidebar:
                                props.hideDashboardSidebarCloseAction !== true,
                            displayMode: effectiveDisplayMode,
                            canShowTranscript: shouldShowTranscriptAction,
                            transcriptContent: transcriptReaderContent,
                            showBlockPageAction: !isContentViewerRoute,
                            showSavePageAction: !isContentViewerRoute,
                        }}
                        sidebarHeaderActions={
                            canPickLayout ? (
                                <SidebarLayoutMenu
                                    value={
                                        effectiveDisplayMode === 'overlay'
                                            ? 'overlay'
                                            : 'sideBySide'
                                    }
                                    onSelect={viewLogic.selectSidebarLayout}
                                    surface="rail"
                                    portalRoot={props.portalRoot}
                                />
                            ) : (
                                props.dashboardHeaderActions
                            )
                        }
                    />
                </Suspense>
            )}
            {props.showContentLoadingState === true && (
                <div
                    className={
                        'absolute inset-0 z-2 grid place-items-center min-h-full h-full bg-background'
                    }
                    role="status"
                    aria-label="Waiting for content entity data"
                    data-testid="sidebar-content-loading"
                />
            )}
        </div>
    )

    const mobileBrowserTopBarLeftAction = shouldRenderMobileBrowserTopBar ? (
        <div className={'flex items-center gap-1 min-w-0'}>
            <LazyTooltip
                render={
                    <ButtonComponent
                        variant="outline"
                        size={'sm'}
                        aria-label={'Back'}
                        onClick={(event) => {
                            event.stopPropagation()
                            props.mobileBrowserNavigation?.onBack()
                        }}
                    >
                        {<ChevronLeftIcon size="16px" className="shrink-0" />}
                    </ButtonComponent>
                }
                side="top"
                align="center"
                sideOffset={4}
                content={'Back'}
            />
        </div>
    ) : null
    const mobileBrowserTopBarRightAction = shouldRenderMobileBrowserTopBar ? (
        <div className={'flex items-center gap-1 min-w-0'}>
            <LazyTooltip
                render={
                    <ButtonComponent
                        variant="outline"
                        size={'sm'}
                        aria-label={
                            isMobileBrowserSidebarHidden
                                ? 'Open actions'
                                : 'Close actions'
                        }
                        onClick={(event) => {
                            event.stopPropagation()
                            viewLogic.toggleMobileActionSidebarFromTopBar(
                                isMobileBrowserSidebarHidden,
                            )
                        }}
                    >
                        {isMobileBrowserSidebarHidden ? (
                            <PanelLeftIcon size="16px" className="shrink-0" />
                        ) : (
                            <XIcon size="16px" className="shrink-0" />
                        )}
                    </ButtonComponent>
                }
                side="top"
                align="center"
                sideOffset={4}
                content={
                    isMobileBrowserSidebarHidden
                        ? 'Open actions'
                        : 'Close actions'
                }
            />
        </div>
    ) : null

    const findButtonConfig = (id: ActionRibbonItemId) =>
        buttonConfigs.find((config) => config.id === id)
    const toPhoneShellActionConfig = (
        config: ActionRibbonButtonConfig | undefined,
        active: boolean,
    ): PhoneShellActionConfig | undefined =>
        config == null
            ? undefined
            : {
                  icon: config.icon,
                  iconFilled: config.iconFilled,
                  label: config.label,
                  ariaLabel: config.ariaLabel,
                  active,
                  isDisabled: config.isDisabled,
                  onClick: config.onClick,
              }
    const askConfig = findButtonConfig('ask')
    const transcriptConfig = findButtonConfig('transcript')
    const hasSummaryAction = effectivePhoneShellAdapter?.openSummary != null
    const notesConfig = findButtonConfig('notes')
    const searchConfig = findButtonConfig('search')
    const tagsConfig = findButtonConfig('addTags')
    const savePageConfig = findButtonConfig('savePage')
    const phoneShellActionConfigs: Partial<
        Record<Exclude<PhoneShellActionId, 'tools'>, PhoneShellActionConfig>
    > = {
        ask: toPhoneShellActionConfig(
            hasSummaryAction && askConfig
                ? { ...askConfig, label: 'Summary' }
                : askConfig,
            askConfig != null &&
                isStandardSidebarOpen &&
                isButtonSelected(askConfig, state),
        ),
        notes: toPhoneShellActionConfig(
            notesConfig,
            notesConfig != null &&
                isStandardSidebarOpen &&
                isButtonSelected(notesConfig, state),
        ),
        search: toPhoneShellActionConfig(
            searchConfig,
            searchConfig != null &&
                isStandardSidebarOpen &&
                isButtonSelected(searchConfig, state),
        ),
        tags: toPhoneShellActionConfig(tagsConfig, isTagPickerSidebarOpen),
        transcript: toPhoneShellActionConfig(
            transcriptConfig,
            transcriptConfig != null &&
                isStandardSidebarOpen &&
                isButtonSelected(transcriptConfig, state),
        ),
        savePage:
            hasSummaryAction && isPageSaved
                ? undefined
                : toPhoneShellActionConfig(savePageConfig, false),
    }

    const mobileTagPickerContent = (
        <MobileTagPicker
            // The sheet keeps its content, and a search belongs to one page. Saving changes the entity id, not the URL.
            key={normalizeComparableUrl(pageLocation.pageHref)}
            contentEntityId={currentContentEntity?.id}
            includeBottomSafeArea={includeBottomSafeArea}
            onClose={viewLogic.closeTagPickerForMobileSidebar}
        />
    )

    const phoneShellMenuContent = (
        <MemexMenuContent
            onClose={() => viewLogic.setSidebarMenuOpen(false)}
            onOpenSettings={viewLogic.openSettingsFromMenu}
            currentThemePreference={currentThemePreference}
            featurebaseJwtToken={user?.featurebaseJwtToken}
            helpTheme={colorTheme}
            helpViewWidth="100%"
            helpViewHeight="100%"
            showChatWithUs={false}
            onSelectTheme={(option) => {
                void props.globalLogic.setColorThemePreference(option)
            }}
        />
    )

    return (
        <>
            {shouldLoadOnboardingResumeOverlay && (
                <Suspense fallback={null}>
                    <OnboardingResumeOverlay
                        showActivationIntro={
                            shouldShowActivationIntro &&
                            !hasDismissedActivationIntro
                        }
                        suppressProgressCard={
                            shouldSuppressActivationProgressCard
                        }
                        showPausedReminder={state.mode === 'ribbon'}
                        portalRoot={props.portalRoot}
                    />
                </Suspense>
            )}
            {renderDeletePageConfirmation()}
            {renderOverlay()}
            {effectivePhoneShellAdapter != null ? (
                <PhoneShell
                    adapter={effectivePhoneShellAdapter}
                    portalContainer={phoneShellPortalContainer}
                    actionConfigs={phoneShellActionConfigs}
                    isRouteSheetOpen={isStandardSidebarOpen}
                    routeSheetContent={sidebarContent}
                    onCloseRouteSheet={viewLogic.closeSidebarOverlay}
                    isTagSheetOpen={isTagPickerSidebarOpen}
                    tagSheetContent={mobileTagPickerContent}
                    onCloseTagSheet={viewLogic.closeTagPickerForMobileSidebar}
                    isMenuSheetOpen={isSidebarMenuOpen}
                    menuTriggerViewportY={viewState.menuTriggerViewportY}
                    menuSheetContent={phoneShellMenuContent}
                    onToggleMenuSheet={viewLogic.toggleSidebarMenu}
                    onCloseMenuSheet={() => viewLogic.setSidebarMenuOpen(false)}
                    isToolsSheetOpen={isToolsSheetOpen}
                    onToggleToolsSheet={viewLogic.toggleToolsSheet}
                    onCloseToolsSheet={viewLogic.closeToolsSheet}
                />
            ) : shouldRenderMobileBrowserTopBar ? (
                <div
                    className={
                        'fixed top-0 left-0 right-0 z-1001 pointer-events-auto'
                    }
                    data-testid="mobile-browser-top-bar"
                >
                    <ContextualActionHeader
                        title={mobileBrowserTopBarTitle}
                        onBack={() => props.mobileBrowserNavigation?.onBack()}
                        canGoBack={props.mobileBrowserNavigation?.canGoBack}
                        backAriaLabel="Back"
                        leftAction={mobileBrowserTopBarLeftAction}
                        rightAction={mobileBrowserTopBarRightAction}
                        titleAlignment="left"
                    />
                </div>
            ) : null}
            {isSidebarOpen &&
                effectiveDisplayMode === 'overlay' &&
                !isFloating &&
                !isObsidianHost &&
                !shouldUsePhoneShell && (
                    <SharedButtonComponent
                        aria-label={'Close sidebar'}
                        data-testid="sidebar-overlay-backdrop"
                        onClick={
                            isTagPickerSidebarOpen
                                ? viewLogic.closeTagPickerForMobileSidebar
                                : () => logic.setMode('default')
                        }
                        className={cn(
                            'w-full h-full fixed inset-0 pointer-events-auto',
                            undefined,
                        )}
                        style={{
                            zIndex:
                                sidebarOverlayZIndex != null
                                    ? sidebarOverlayZIndex - 1
                                    : 999,
                        }}
                        variant="ghost"
                        size={'sm'}
                    />
                )}
            {!shouldUsePhoneShell &&
                (state.hasSidebarBeenOpened ||
                    shouldPreloadDashboard ||
                    isTagPickerSidebarOpen) && (
                    <SidebarFrame
                        isSidebarOpen={isSidebarOpen}
                        isTagPickerSidebarOpen={isTagPickerSidebarOpen}
                        floatingTagPicker={
                            state.isTagPickerOpen && mobileTagPickerContent
                        }
                        shouldShowMobileActionBarRail={
                            shouldShowMobileActionBarRail
                        }
                        isObsidianHost={isObsidianHost}
                        isDocumentFlowSidepanel={isDocumentFlowSidepanel}
                        useMobileActionBarLayout={useMobileActionBarLayout}
                        useMobileOverlaySidebarLayout={
                            useMobileOverlaySidebarLayout
                        }
                        isResizing={state.isResizing}
                        width={effectiveWidth}
                        minWidth={sidebarMinWidth}
                        maxWidth={props.maxWidth}
                        zIndex={sidebarOverlayZIndex}
                        canResizeFromKeyboard={
                            props.useDocumentFlowSidepanel === true
                        }
                        onResizeKeyDown={logic.resizeFromKeyboard}
                        onResizeStart={logic.startResizing}
                        isFloating={isFloating}
                        floatingHeader={
                            <FloatingSidebarHeader
                                buttonConfigs={buttonConfigs}
                                selection={state}
                                portalRoot={props.portalRoot}
                                onSelectLayout={viewLogic.selectSidebarLayout}
                                onClose={viewLogic.closeSidebarOverlay}
                            />
                        }
                    >
                        {sidebarContent}
                    </SidebarFrame>
                )}
            {!shouldUsePhoneShell &&
            useMobileActionBarLayout &&
            mobileTagPickerPortalContainer != null ? (
                <MobileBottomSheetPortal
                    portalContainer={mobileTagPickerPortalContainer}
                    isOpen={isTagPickerSidebarOpen}
                    keepAlive
                    ariaLabel="Tags"
                    panelHeight="74vh"
                    contentVariant="content"
                    bodyPadding="none"
                    // The picker's list scrolls. A scrolling sheet would let it render every tag.
                    scrollable={false}
                    onClose={viewLogic.closeTagPickerForMobileSidebar}
                >
                    {mobileTagPickerContent}
                </MobileBottomSheetPortal>
            ) : null}
            {(isSidebarMenuOpen || hasMountedSidebarMenuOverlay) &&
                canOpenAccountMenuPopup &&
                sidebarMenuButtonElement != null && (
                    <MemexMenuOverlay
                        isOpen={isSidebarMenuOpen}
                        targetRef={sidebarMenuButtonElement}
                        placement={
                            state.mode === 'sidebar'
                                ? 'left-end'
                                : useTabletActionRibbon ||
                                    triggerPosition === 'bottom'
                                  ? 'top-start'
                                  : 'bottom-start'
                        }
                        onClose={() => viewLogic.setSidebarMenuOpen(false)}
                        onOpenSettings={viewLogic.openSettingsFromMenu}
                        currentThemePreference={currentThemePreference}
                        featurebaseJwtToken={user?.featurebaseJwtToken}
                        helpTheme={colorTheme}
                        helpMenuLabel="Help & Support Chat"
                        showChatWithUs={false}
                        onSelectTheme={(option) => {
                            void props.globalLogic.setColorThemePreference(
                                option,
                            )
                        }}
                    />
                )}
            {state.isTagPickerOpen &&
                !useMobileActionBarLayout &&
                (state.tagPickerTargetElement ??
                    (state.mode === 'ribbon'
                        ? ribbonAddTagsElement
                        : null)) && (
                    <TagPicker
                        {...props}
                        contentIds={
                            currentContentEntity
                                ? [currentContentEntity.id]
                                : []
                        }
                        targetRef={
                            state.tagPickerTargetElement ??
                            (state.mode === 'ribbon'
                                ? ribbonAddTagsElement
                                : null)
                        }
                        onEscape={() =>
                            // Keep the ribbon when the picker closes because
                            // another ribbon button was pressed, so that
                            // button's click still lands.
                            logic.closeTagPicker({
                                keepRibbonOpen:
                                    ribbonRef.current?.matches(':hover') ===
                                    true,
                            })
                        }
                        placement={
                            state.mode === 'sidebar'
                                ? 'left-start'
                                : 'bottom-start'
                        }
                        onSelect={(tag) =>
                            globalLogic.plugins.tags.addTagForContentEntity({
                                contentId:
                                    currentContentEntity?.id as ContentEntity['id'],
                                tagId: tag.id,
                            })
                        }
                    />
                )}
            {state.isAutoTaggingManagerOpen ? (
                <Suspense fallback={null}>
                    <AutoTaggingManagerOverlay
                        isOpen
                        renderAsBottomSheet={useMobileActionBarLayout}
                        renderTagPicker={TagPicker}
                        onClose={logic.closeAutoTaggingManager}
                    />
                </Suspense>
            ) : null}
        </>
    )
}

// Reviewed: RX-10
const hoverSwap =
    'inline-grid items-center justify-center *:col-start-1 *:row-start-1 [&_[data-ribbon-hover-state=hover]]:opacity-0 [html[data-memex-hover-interactions]_button:hover_&>:not([data-ribbon-hover-state=hover])]:opacity-0 [html[data-memex-hover-interactions]_button:hover_&_[data-ribbon-hover-state=hover]]:opacity-100'
