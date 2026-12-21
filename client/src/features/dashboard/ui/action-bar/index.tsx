import { useDomHost } from '@/features/core/logic/dom-host'
import { MenuShortcut } from '@/features/core/ui/components/responsive-menu'
import { KeyDisplayLogic } from '@/features/core/ui/components/key-display/logic'
import { useFrontendApp } from '@/features/core/ui/frontend-app-context'
import { Popover, PopoverPopup } from '@/features/core/ui/coss/popover'
import { useOverlay } from '@/features/core/ui/components/overlay'
import type { DashboardDisplayContext } from '../../action-bar/layout'
import { DashboardRoute } from '../../event-router'
import { ReaderSidebarContent } from '@/features/reader-sidebar/types'
import { type AgentPluginSetupProps } from '@/features/external-agent-handoff/ui/agent-plugin-setup'
import { type ShortcutActionId } from '@app/common/features/users/types'
import type {
    AriaRole,
    HTMLAttributeAnchorTarget,
    MouseEvent,
    ReactNode,
} from 'react'
import { IconSource } from '@/features/icons/types'
import { Alert } from '@/features/core/ui/coss/alert'
import { AlertDescription } from '@/features/core/ui/coss/alert'
import { AlertTitle } from '@/features/core/ui/coss/alert'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { Button } from '@/features/core/ui/coss/button'
import Icon from '@/features/icons/icon'
import { SourceIcon } from '@/features/icons/source-icon'
import type { Placement } from '@/features/core/ui/components/overlay'
import {
    Avatar,
    AvatarImage,
    AvatarFallback,
} from '@/features/core/ui/coss/avatar'
import { Skeleton } from '@/features/core/ui/coss/skeleton'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { isNativeAppShell } from '@/features/ui-environment/device-info'
import { ADD_CONTENT_MENU_MIN_WIDTH } from '../../action-bar/layout'
import { ADD_CONTENT_MENU_VIEWPORT_PADDING } from '../../action-bar/layout'
import { LOW_CREDIT_REMINDER_THRESHOLDS_MICROS } from '@app/common/features/entitlements/constants'
import {
    formatCredits,
    formatCreditsCompact,
    getTotalUsageBalanceMicros,
} from '@app/common/features/entitlements/utils/usage-balance'
import { AlertAction as AlertActions } from '@/features/core/ui/coss/alert'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { ThemePreferenceSwitch } from '@/features/ui-theme/ui/theme-preference-switch'
import { KINDLE_IMPORT_FEATURE_FLAG_ID } from '@app/common/features/feature-flags'
import { SETTINGS_CONFIG } from '@app/common/features/users/types'
import { DOWNLOAD_LINKS } from '../../action-bar/download-links'
import { useFeatureFlag } from '@/features/feature-flags/ui'
import { preloadSettingsUI } from '@/features/settings/preload-ui'
import { useResolvedImageCandidateWithBgModules } from '@/features/image-support/ui/use-resolved-image-candidate'
import { KeyDisplay } from '@/features/keyboard-shortcuts/ui/key-display'
import { useUIContext } from '@/ui-scripts/context-provider'
import { useUICapabilities } from '@/ui-scripts/ui-capabilities'
import { getHostedMemexUrl } from '@/utils/memex-url-utils'
import type { UIThemePreference } from '@/utils/ui-theme-bootstrap'
import {
    getMemexUserAvatarUrl,
    MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
} from '@/utils/user-avatar-url'
import {
    ADD_CONTENT_FINISHED_IMPORT_DESCRIPTION,
    DashboardImportProgressButton,
} from '../import-progress-button'
import { isDashboardImportProgressFinished } from '../../import-progress-model'
import {
    ADD_CONTENT_MENU_ACTIONS,
    DashboardActionBarLogic,
    type DashboardActionBarProps as DashboardActionBarLogicInputs,
} from '../../action-bar/logic'
import {
    selectCurrentPageHasNotes,
    selectIsCurrentPageSaved,
    useDashboardActionBarLogicInputs,
    useDashboardImportProgress,
} from '../../action-bar/global-subscriptions'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { ADD_CONTENT_MENU_OFFSET } from '../../action-bar/layout'
import {
    DashboardAddContentOverlay,
    DashboardAddContentMenuPopout,
    DashboardImportProgressPopout,
    DashboardKindleInstallOverlay,
    DashboardAgentPluginSetupOverlay,
    DashboardKindleImportStartingOverlay,
    AutoTaggingManagerOverlay,
    TagPicker,
} from '../../action-bar/lazy-overlays'
import {
    AudioLinesIcon,
    BanIcon,
    BookOpenIcon,
    BotIcon,
    Columns2Icon,
    CommentIcon,
    EyeIcon,
    FileIcon,
    HashIcon,
    HeartIcon,
    LinkIcon,
    MessagesSquareIcon,
    MoonIcon,
    PanelLeftCloseIcon,
    PanelLeftOpenIcon,
    PuzzleIcon,
    SearchIcon,
    SettingsIcon,
    SunIcon,
    Trash2Icon,
    XIcon,
} from '@/features/icons'

export {
    DashboardAddContentOverlay,
    DashboardAddContentMenuPopout,
    DashboardImportProgressPopout,
} from '../../action-bar/lazy-overlays'

export type ListMenuItem = {
    id?: string
    label: ReactNode
    content?: ReactNode
    icon?: IconSource
    iconComponent?: ReactNode
    iconOriginalImage?: boolean
    ariaLabel?: string
    title?: string
    disabled?: boolean
    selected?: boolean
    testId?: string
    tooltipContent?: ReactNode
    tooltipPlacement?: import('@/features/core/ui/components/overlay').Placement
    endAdornment?: ReactNode
    role?: AriaRole
    href?: string
    target?: HTMLAttributeAnchorTarget
    rel?: string
    onClick: (event: MouseEvent<HTMLElement>) => void
}

const THEME_PREFERENCE_OPTIONS: UIThemePreference[] = [
    'light',
    'dark',
    'system',
]
type DashboardActionMode = 'search' | 'ask'
export type DashboardActionModeSelectionOptions = {
    openInSideColumn: boolean
    shiftKey?: boolean
    syncUrl?: boolean
}
export type DashboardSidebarShellState = {
    canToggleSideBySide: boolean
    canCloseSidebar?: boolean
    displayMode: 'overlay' | 'sidepanel'
    canShowTranscript?: boolean
    transcriptContent?: ReaderSidebarContent
    showBlockPageAction?: boolean
    showSavePageAction?: boolean
    headerActions?: ReactNode
}
const addContentMenuDetails = {
    openAddContent: {
        id: 'add-urls',
        label: 'Add URL(s)',
        icon: LinkIcon,
    },
    openAddContentFiles: {
        id: 'add-files',
        label: 'Add PDFs and images',
        icon: FileIcon,
    },
    createAddContentView: {
        id: 'create-view',
        label: 'Create View',
        icon: EyeIcon,
    },
    openAutoTaggingManager: {
        id: 'auto-tagging-rule',
        label: 'Auto-Tagging rule',
        icon: BotIcon,
    },
}

export const getDashboardAddContentMenuItems = (
    logic: DashboardActionBarLogic,
): ListMenuItem[] =>
    ADD_CONTENT_MENU_ACTIONS.map((action, index) => {
        const item = addContentMenuDetails[action]
        return {
            ...item,
            ariaLabel: item.label,
            title: item.label,
            endAdornment: (
                <MenuShortcutKeys keys={['Option', String(index + 1)]} />
            ),
            onClick: () => logic.selectAddContentMenuAction(action),
        }
    })

function getActionShortcutKeys(
    shortcutSettings: typeof SETTINGS_CONFIG.shortcuts,
    shortcutId?: ShortcutActionId,
) {
    if (!shortcutId || !shortcutSettings.config.enabled) {
        return null
    }
    const action = shortcutSettings.actions.find(
        (shortcutAction) => shortcutAction.id === shortcutId,
    )
    if (!action?.config.enabled) {
        return null
    }
    return action.config.shortcut
}
export { useDashboardImportProgress }
const MenuShortcutKeys = ({ keys }: { keys: string[] }) => {
    const app = useFrontendApp()
    const { state } = useLogic({
        LogicClass: KeyDisplayLogic,
        deps: { bgModules: app.api.background, logger: app.services.logger },
        inputs: { keys },
    })
    return <MenuShortcut>{state.formattedKeys.join('')}</MenuShortcut>
}
export interface DashboardActionBarProps {
    activeMode: DashboardActionMode
    activeModes?: DashboardActionMode[]
    activeRoute?: DashboardRoute
    legalPageQuery: string
    onOpenSettings: () => void
    onOpenFileDropOverlay: () => void
    onCreateView: () => void
    onLogout: () => void
    onCloseActiveSidebarRoute?: () => void
    onCloseMode: (mode: DashboardActionMode) => void
    onSelectMode: (
        mode: DashboardActionMode,
        options: DashboardActionModeSelectionOptions,
    ) => void
    canOpenSideColumn?: boolean
    isMobile?: boolean
    shouldUseMobileSafeArea?: boolean
    hasInstalledExtension?: boolean
    context?: DashboardDisplayContext
    showAskAction?: boolean
    showAddContentAction?: boolean
    searchFilterSidebar?: {
        isOpen: boolean
        onToggleOpen: () => void
    }
    sidebarShellState?: DashboardSidebarShellState
}
// Reads layout, so it takes isOpen to be measured again when the menu
// opens or closes.
function measureAddContentMenuPlacement(params: {
    displayContext: DashboardDisplayContext
    targetElement: HTMLElement | null
    isOpen: boolean
}): 'left-start' | 'right-start' {
    const preferredPlacement =
        params.displayContext === 'sidebar' ? 'left-start' : 'right-start'
    const targetElement = params.targetElement
    if (!targetElement || typeof window === 'undefined') {
        return preferredPlacement
    }
    const targetRect = targetElement.getBoundingClientRect()
    const requiredSideSpace =
        ADD_CONTENT_MENU_MIN_WIDTH +
        ADD_CONTENT_MENU_OFFSET +
        ADD_CONTENT_MENU_VIEWPORT_PADDING
    const hasLeftSpace = targetRect.left >= requiredSideSpace
    const hasRightSpace =
        window.innerWidth - targetRect.right >= requiredSideSpace
    if (preferredPlacement === 'left-start' && !hasLeftSpace) {
        return hasRightSpace ? 'right-start' : preferredPlacement
    }
    if (preferredPlacement === 'right-start' && !hasRightSpace) {
        return hasLeftSpace ? 'left-start' : preferredPlacement
    }
    return preferredPlacement
}
export const DashboardActionBar = ({
    activeMode,
    activeModes,
    activeRoute,
    legalPageQuery,
    onOpenSettings,
    onOpenFileDropOverlay,
    onCreateView,
    onLogout,
    onCloseActiveSidebarRoute,
    onCloseMode,
    onSelectMode,
    canOpenSideColumn = true,
    isMobile = false,
    shouldUseMobileSafeArea = false,
    hasInstalledExtension,
    context: displayContext = 'dashboard',
    showAskAction = true,
    showAddContentAction = true,
    searchFilterSidebar,
    sidebarShellState,
}: DashboardActionBarProps) => {
    const context = useUIContext()
    const { globalLogic } = context
    const baseLogicInputs = useDashboardActionBarLogicInputs(context)
    const globalState = useLogicState(globalLogic)
    const settingsState = useLogicState(globalLogic.plugins.settings)
    const userEntitlements = globalState.user?.entitlements ?? null
    const colorThemePreference = globalState.colorThemePreference
    const currentColorTheme = globalState.colorTheme
    const userId = globalState.user?.id
    const userName = globalState.user?.name
    const userEmail = globalState.user?.email
    const featurebaseJwtToken = globalState.user?.featurebaseJwtToken
    const pageHasNotes = selectCurrentPageHasNotes(globalState)
    const isPageSaved = selectIsCurrentPageSaved(globalState)
    const shortcutSettings =
        settingsState.settings?.shortcuts ?? SETTINGS_CONFIG.shortcuts
    const dashboardImportProgress = useDashboardImportProgress(globalLogic)
    const { accountMenu, kindleImport } = useUICapabilities()
    const { MemexMenuOverlay } = accountMenu
    const canUseKindleImport = useFeatureFlag(KINDLE_IMPORT_FEATURE_FLAG_ID)
    const isAuthenticated = userId != null
    const shouldShowPrimaryActionButton =
        isAuthenticated && (sidebarShellState != null || showAddContentAction)
    const ownedLogicInputs1: DashboardActionBarLogicInputs = {
        ...baseLogicInputs,
        canUseKindleImport,
        hasInstalledExtension,
        activeRoute,
        isMobileSidebarContext: displayContext === 'sidebar' && isMobile,
        canOpenSideColumn,
        canUseAddContentShortcuts:
            shouldShowPrimaryActionButton && sidebarShellState == null,
        dashboardImportProgress,
        onOpenFileDropOverlay,
        onCreateView,
        onCloseActiveSidebarRoute,
        onCloseMode,
        onSelectMode,
    }
    const { logic, state } = useLogic({
        LogicClass: DashboardActionBarLogic,
        deps: {
            services: context.services,
            globalLogic: context.globalLogic,
            bgModules: context.bgModules,
            storage: context.storage,
            connectsShortcuts: true,
        },
        inputs: ownedLogicInputs1,
    })
    const addContentMenuTargetElement = useDomHost(
        logic.addContentMenuAnchor,
        state.isAddContentMenuOpen,
    )
    const { attach: setAddContentMenuTargetElement } =
        logic.addContentMenuAnchor
    const themeSelectorTargetElement = useDomHost(
        logic.themeSelectorAnchor,
        state.hasThemeSelectorMounted,
    )
    const { attach: setThemeSelectorTargetElement } = logic.themeSelectorAnchor
    const downloadTargetElement = useDomHost(
        logic.downloadAnchor,
        state.hasDownloadMenuMounted,
    )
    const { attach: setDownloadTargetElement } = logic.downloadAnchor
    const profileTargetElement = useDomHost(
        logic.profileAnchor,
        state.hasProfileMenuMounted,
    )
    const { attach: setProfileTargetElement } = logic.profileAnchor
    const usageBalanceMicros = getTotalUsageBalanceMicros(userEntitlements)
    const creditsNumberLabel = formatCredits(usageBalanceMicros)
    const creditsCompactLabel =
        formatCreditsCompact(usageBalanceMicros).toLowerCase()
    const creditsLabel = `${creditsNumberLabel} credits`
    const isLowOnCredits =
        usageBalanceMicros <= LOW_CREDIT_REMINDER_THRESHOLDS_MICROS[0]
    const currentThemePreference = colorThemePreference ?? 'system'
    const showAccountActions = !accountMenu.hideSidebarAccountActions
    const userAvatarUrl =
        showAccountActions && userId
            ? getMemexUserAvatarUrl(userId, context.services.runtimeConfig)
            : undefined
    const isMobileSidebarContext = displayContext === 'sidebar' && isMobile
    const sidebarActionSize =
        displayContext === 'sidebar' ? 'icon-xl' : 'icon-sm'
    const sidebarActionFootprint =
        displayContext === 'sidebar' ? 'size-11 sm:size-10' : undefined
    const sidebarActionGlyph =
        displayContext === 'sidebar' ? 'size-4.5 sm:size-4' : undefined
    const mcpConnectedProviders = settingsState.settings?.mcpConnected
    const { resolvedSrc: userAvatarSrc, status: userAvatarStatus } =
        useResolvedImageCandidateWithBgModules(
            userAvatarUrl,
            context.bgModules,
            {
                maxAgeMs: MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
            },
        )
    // The account slot shows from the first frame; only a dashboard known to be signed out has none.
    const shouldShowAccountSlot =
        showAccountActions &&
        (isAuthenticated || globalState.hasAuthSession !== false)
    // One skeleton covers the unknown user, the avatar resolution and the image load, so the slot switches once: to the image or the letter.
    const isAccountAvatarLoading =
        !isAuthenticated ||
        (userAvatarStatus === 'ready'
            ? state.accountAvatarSettledSrc !== userAvatarSrc
            : userAvatarStatus !== 'unavailable')
    const activeModeSet = new Set(activeModes ?? [activeMode])
    const isSplitMode = activeModeSet.has('search') && activeModeSet.has('ask')
    const splitModeRouteIsFocused =
        activeRoute === 'search' || activeRoute === 'agent-chat'
    const shouldShowActiveModeFallback =
        activeRoute != null || !isMobileSidebarContext
    const searchIsActive =
        (activeRoute == null && shouldShowActiveModeFallback) ||
        (isSplitMode && splitModeRouteIsFocused)
            ? activeModeSet.has('search')
            : activeRoute === 'search'
    const askIsActive =
        (activeRoute == null && shouldShowActiveModeFallback) ||
        (isSplitMode && splitModeRouteIsFocused)
            ? activeModeSet.has('ask')
            : activeRoute === 'agent-chat'
    const notesIsActive =
        displayContext === 'sidebar' && activeRoute === 'notes'
    const transcriptIsActive =
        displayContext === 'sidebar' && activeRoute === 'transcript'
    const settingsIsActive =
        displayContext === 'sidebar' && activeRoute === 'settings'
    const hoveredMode = state.hoveredMode
    const isSavePageButtonHovered = state.isSavePageButtonHovered
    const searchButtonShowsClose = isSplitMode && hoveredMode === 'search'
    const askButtonShowsClose = isSplitMode && hoveredMode === 'ask'
    const tooltipPlacement = displayContext === 'sidebar' ? 'left' : 'right'
    const popoutPlacement =
        displayContext === 'sidebar' ? 'left-end' : 'right-end'
    const addContentMenuPlacement = measureAddContentMenuPlacement({
        displayContext,
        targetElement: addContentMenuTargetElement,
        isOpen: state.isAddContentMenuOpen,
    })
    const sidebarToggleClosesSidebar =
        displayContext === 'sidebar' &&
        sidebarShellState != null &&
        sidebarShellState.canCloseSidebar !== false
    const shouldShowKindleImportAlert =
        canUseKindleImport &&
        state.kindleImportNeedsAttention &&
        !state.kindleImportAlertDismissed
    const handleOpenHelpChat = (event: MouseEvent<HTMLElement>) => {
        void logic.toggleHelpChat({
            anchor: event.currentTarget,
            fallbackToHelpDesk: displayContext === 'sidebar',
        })
    }
    const sidebarToggleClosesRoute =
        isMobileSidebarContext &&
        activeRoute != null &&
        onCloseActiveSidebarRoute != null
    const shouldShowIntegrationsLoading =
        canUseKindleImport &&
        displayContext === 'sidebar' &&
        state.isKindleImportSyncing
    const kindleSyncTooltip = kindleImport.formatSyncTooltip({
        lastSyncAt: state.kindleImportLastSyncAt,
        syncsPerDay:
            state.kindleImportSyncsPerDay ?? kindleImport.defaultSyncsPerDay,
    })
    const { closeActiveMobileSidebarRouteOnRepeat } = logic
    const savePageButtonShowsDelete =
        sidebarShellState != null && isPageSaved && isSavePageButtonHovered
    const SavePageButtonIcon = savePageButtonShowsDelete
        ? Trash2Icon
        : HeartIcon
    const savePageButtonIconFill =
        !savePageButtonShowsDelete && isPageSaved ? 'currentColor' : 'none'
    const savePageButtonLabel = savePageButtonShowsDelete
        ? 'Delete'
        : isPageSaved
          ? 'Saved'
          : 'Save page'
    const getActionShortcutTooltip = (
        label: string,
        shortcutId?: ShortcutActionId,
        bottomLine?: ReactNode,
    ) => {
        const shortcutKeys = getActionShortcutKeys(shortcutSettings, shortcutId)
        if (shortcutKeys == null && bottomLine == null) {
            return label
        }
        return (
            <div className={'flex flex-col items-center gap-1'}>
                <span>{label}</span>
                {shortcutKeys != null ? (
                    <div>
                        <KeyDisplay keys={shortcutKeys} />
                    </div>
                ) : null}
                {bottomLine}
            </div>
        )
    }
    const getSharedSidebarActionTooltip = (
        label: string,
        shortcutId?: ShortcutActionId,
        bottomLine?: ReactNode,
    ) =>
        displayContext === 'sidebar'
            ? getActionShortcutTooltip(label, shortcutId, bottomLine)
            : label
    const savePageTooltip = getSharedSidebarActionTooltip(
        savePageButtonShowsDelete
            ? 'Delete'
            : isPageSaved
              ? 'Saved'
              : 'Save Page',
        'savePage',
        !savePageButtonShowsDelete && !isPageSaved ? (
            <div>
                <span>+</span>
                <KeyDisplay keys={['Shift']} />
                <span>for all open tabs</span>
            </div>
        ) : undefined,
    )
    const tagPageTooltip = getSharedSidebarActionTooltip(
        'Add tags to page',
        'addTag',
    )
    const notesTooltip = getSharedSidebarActionTooltip(
        'Show notes',
        'showNotes',
    )
    const searchTooltip =
        displayContext === 'sidebar'
            ? getSharedSidebarActionTooltip('My Library', 'search')
            : 'My Library'
    const askTooltip =
        displayContext === 'sidebar' ? (
            getSharedSidebarActionTooltip(
                'Ask',
                'askAi',
                <div>
                    <span>+</span>
                    <KeyDisplay keys={['Shift']} />
                    <span>for custom prompt</span>
                </div>,
            )
        ) : !canOpenSideColumn ? (
            'Ask AI'
        ) : (
            <div className={'flex flex-col items-start text-left gap-0.5'}>
                <span>Ask AI</span>
                <span className={cn(true, 'text-muted-foreground')}>
                    +
                    <KeyDisplay keys={['Shift']} />
                    for new column
                </span>
            </div>
        )
    const kindleIntegrationMenuItems: ListMenuItem[] = canUseKindleImport
        ? [
              state.isKindleImportConfigured
                  ? {
                        id: 'kindle-sync',
                        label: state.isKindleImportSyncing
                            ? 'Syncing...'
                            : 'Sync Kindle',
                        icon: 'kindleMonochrome',
                        ariaLabel: 'Sync Kindle',
                        title: 'Sync Kindle',
                        disabled: state.isKindleImportSyncing,
                        tooltipContent: (
                            <div
                                className={'flex flex-col items-center gap-0.5'}
                            >
                                <div>{kindleSyncTooltip.title}</div>
                                <div
                                    className={cn(
                                        true,
                                        'text-muted-foreground',
                                    )}
                                >
                                    {kindleSyncTooltip.lastSync}
                                </div>
                            </div>
                        ),
                        tooltipPlacement,
                        onClick: () => {
                            logic.manualSyncKindleImport()
                        },
                    }
                  : {
                        id: 'kindle-connect',
                        label: 'Kindle',
                        icon: 'kindleMonochrome',
                        ariaLabel: 'Connect Kindle import',
                        title: 'Connect Kindle import',
                        onClick: () => {
                            void logic.startKindleImportLogin()
                        },
                    },
          ]
        : []
    const integrationMenuItems: ListMenuItem[] = shouldShowKindleImportAlert
        ? []
        : [
              ...kindleIntegrationMenuItems,
              ...DOWNLOAD_LINKS.flatMap((link) => {
                  const agentProvider =
                      link.agentPluginId === 'chatgpt'
                          ? 'codex'
                          : link.agentPluginId
                  const connectionSummary =
                      agentProvider && mcpConnectedProviders?.[agentProvider]
                          ? 'Connected'
                          : undefined
                  const isAgentPluginSetup = link.agentPluginId != null
                  const integrationItem: ListMenuItem = {
                      id: link.label,
                      label: connectionSummary
                          ? `${link.label} · ${connectionSummary}`
                          : link.label,
                      icon: link.icon,
                      iconOriginalImage: link.originalImage,
                      ariaLabel: connectionSummary
                          ? `${link.ariaLabel}. ${connectionSummary}.`
                          : link.ariaLabel,
                      title: connectionSummary
                          ? `${link.title}. ${connectionSummary}.`
                          : link.title,
                      href: isAgentPluginSetup ? undefined : link.href,
                      target: isAgentPluginSetup
                          ? undefined
                          : (link.target ?? '_blank'),
                      rel: isAgentPluginSetup
                          ? undefined
                          : (link.rel ?? 'noopener noreferrer'),
                      onClick: () => {
                          if (link.agentPluginId) {
                              logic.openAgentPluginSetup(link.agentPluginId)
                              return
                          }
                          logic.closeDownloadMenu()
                      },
                  }
                  return [integrationItem]
              }),
          ]
    const isDashboardImportFinished = isDashboardImportProgressFinished(
        dashboardImportProgress,
    )
    const handleAddContentButtonTrigger = () =>
        logic.triggerAddContentButton(dashboardImportProgress)
    const hideDashboardImportProgress = () =>
        logic.hideDashboardImportProgress()
    const addContentMenuItems = getDashboardAddContentMenuItems(logic)
    const popoverBinding3 = useOverlay({
        kind: 'popover',
        isOpen: state.isThemeSelectorOpen,
        targetRef: themeSelectorTargetElement,
        placement: popoutPlacement,
        offset: 12,
        onClose: logic.closeThemeSelector,
    })
    const popoverBinding2 = useOverlay({
        kind: 'popover',
        isOpen: state.isDownloadMenuOpen,
        targetRef: downloadTargetElement,
        placement: popoutPlacement,
        offset: 12,
        onClose: logic.closeDownloadMenu,
    })
    return (
        <>
            <nav
                aria-label="Dashboard actions"
                className={cn(
                    'relative z-1200 flex-none h-full box-border flex flex-col justify-between items-center border-sidebar-border text-sidebar-foreground',
                    displayContext === 'sidebar'
                        ? 'border-l bg-sidebar'
                        : 'border-r bg-background',
                    isMobileSidebarContext
                        ? 'basis-11.25 w-11.25 min-w-11.25 px-0 *:w-full'
                        : 'basis-14 w-14 min-w-14 px-2',
                    !shouldUseMobileSafeArea && 'pt-3',
                )}
                style={{
                    paddingBottom: isNativeAppShell()
                        ? 'calc(var(--memex-native-safe-area-inset-bottom, 0px) + 12px)'
                        : 'calc(env(safe-area-inset-bottom, 0px) + 12px)',
                    ...(shouldUseMobileSafeArea
                        ? {
                              paddingTop:
                                  'calc(env(safe-area-inset-top, 0px) + 12px)',
                          }
                        : undefined),
                }}
            >
                <div className="flex w-full min-h-0 flex-1 flex-col items-center gap-2">
                    <div
                        className={cn(
                            'flex items-center justify-start gap-1 min-h-8',
                            displayContext === 'sidebar'
                                ? 'flex-row-reverse'
                                : 'flex-row',
                        )}
                    >
                        <div
                            aria-hidden="true"
                            className={cn(
                                'flex flex-none items-center justify-center',
                                sidebarActionFootprint ?? 'size-8',
                            )}
                        >
                            <Icon icon="memexLogoSolid" size="24px" />
                        </div>
                    </div>
                    {sidebarToggleClosesSidebar ? (
                        <div
                            data-dashboard-sidebar-toggle="true"
                            className={cn(
                                'flex flex-none items-center justify-center',
                                sidebarActionFootprint ?? 'w-10 min-h-8',
                            )}
                        >
                            <LazyTooltip
                                render={
                                    <Button
                                        onClick={() =>
                                            context.events.emitDetached({
                                                type: 'dashboardSidebarCloseRequested',
                                            })
                                        }
                                        variant={'ghost'}
                                        size={sidebarActionSize}
                                        aria-label="Close sidebar"
                                    >
                                        <XIcon
                                            className={cn(
                                                'shrink-0',
                                                sidebarActionGlyph,
                                            )}
                                        />
                                    </Button>
                                }
                                side={tooltipPlacement}
                                align="center"
                                sideOffset={4}
                                content={'Close sidebar'}
                            />
                        </div>
                    ) : null}
                    {sidebarShellState?.headerActions}
                    <div
                        className={cn(
                            'flex flex-col items-center mt-4',
                            displayContext === 'sidebar' ? 'gap-2' : 'gap-3',
                        )}
                    >
                        {searchFilterSidebar != null ? (
                            <div
                                data-dashboard-sidebar-toggle="true"
                                className={cn(
                                    'flex items-center justify-center',
                                    sidebarActionFootprint ?? 'size-10',
                                )}
                            >
                                <LazyTooltip
                                    render={
                                        <Button
                                            onClick={
                                                searchFilterSidebar.onToggleOpen
                                            }
                                            variant={'ghost'}
                                            size="icon-xl"
                                            aria-label={
                                                searchFilterSidebar.isOpen
                                                    ? 'Collapse sidebar'
                                                    : 'Expand sidebar'
                                            }
                                            aria-expanded={
                                                searchFilterSidebar.isOpen
                                            }
                                            data-search-filters-toggle="true"
                                            data-action-id="toggle-search-filters"
                                        >
                                            {searchFilterSidebar.isOpen ? (
                                                <PanelLeftCloseIcon className="size-4.5 sm:size-4" />
                                            ) : (
                                                <PanelLeftOpenIcon className="size-4.5 sm:size-4" />
                                            )}
                                        </Button>
                                    }
                                    side={tooltipPlacement}
                                    align="center"
                                    sideOffset={4}
                                    content={
                                        searchFilterSidebar.isOpen
                                            ? 'Collapse sidebar'
                                            : 'Expand sidebar'
                                    }
                                />
                            </div>
                        ) : null}
                        {shouldShowPrimaryActionButton &&
                        sidebarShellState?.showSavePageAction !== false ? (
                            <div
                                data-sidebar-action="save"
                                data-dashboard-add-content-import-anchor={
                                    sidebarShellState ? undefined : 'true'
                                }
                                ref={
                                    sidebarShellState
                                        ? undefined
                                        : setAddContentMenuTargetElement
                                }
                                className={cn(
                                    'flex items-center justify-center',
                                    displayContext === 'sidebar' && 'order-1',
                                    sidebarShellState != null &&
                                        sidebarActionFootprint != null
                                        ? sidebarActionFootprint
                                        : 'size-8 min-w-8 min-h-8',
                                )}
                            >
                                {sidebarShellState ? (
                                    <LazyTooltip
                                        render={
                                            <Button
                                                onMouseEnter={() =>
                                                    logic.setSavePageButtonHovered(
                                                        true,
                                                    )
                                                }
                                                onMouseLeave={() =>
                                                    logic.setSavePageButtonHovered(
                                                        false,
                                                    )
                                                }
                                                onClick={(event) =>
                                                    logic.clickSavePageButton({
                                                        shiftKey:
                                                            event.shiftKey,
                                                        showsDelete:
                                                            savePageButtonShowsDelete,
                                                    })
                                                }
                                                variant={'ghost'}
                                                size={sidebarActionSize}
                                                aria-label={savePageButtonLabel}
                                            >
                                                {
                                                    <SavePageButtonIcon
                                                        className={cn(
                                                            'shrink-0',
                                                            sidebarActionGlyph,
                                                        )}
                                                        fill={
                                                            savePageButtonIconFill
                                                        }
                                                    />
                                                }
                                            </Button>
                                        }
                                        side={tooltipPlacement}
                                        align="center"
                                        sideOffset={4}
                                        content={savePageTooltip}
                                    />
                                ) : (
                                    <DashboardImportProgressButton
                                        progress={dashboardImportProgress}
                                        ariaLabel="Add content"
                                        finishedAriaDescription={
                                            ADD_CONTENT_FINISHED_IMPORT_DESCRIPTION
                                        }
                                        actionId="dashboard-add-content"
                                        tooltip={
                                            state.isAddContentMenuOpen
                                                ? undefined
                                                : 'Add content'
                                        }
                                        tooltipPlacement={tooltipPlacement}
                                        onClick={handleAddContentButtonTrigger}
                                    />
                                )}
                            </div>
                        ) : null}
                        {!sidebarShellState && state.isAddContentMenuOpen && (
                            <DashboardAddContentMenuPopout
                                isOpen={state.isAddContentMenuOpen}
                                targetElement={addContentMenuTargetElement}
                                placement={addContentMenuPlacement}
                                onClose={logic.closeAddContentMenu}
                                items={addContentMenuItems}
                            />
                        )}
                        {sidebarShellState ? (
                            <div
                                data-sidebar-action="tags"
                                className={
                                    displayContext === 'sidebar'
                                        ? 'order-3 flex flex-col items-center'
                                        : 'contents'
                                }
                            >
                                <LazyTooltip
                                    render={
                                        <Button
                                            onClick={(event) =>
                                                context.events.emitDetached({
                                                    type: 'dashboardPageTagRequested',
                                                    targetElement:
                                                        event.currentTarget as HTMLElement,
                                                })
                                            }
                                            variant={'ghost'}
                                            size={sidebarActionSize}
                                            aria-label="Tag page"
                                        >
                                            <HashIcon
                                                className={cn(
                                                    'shrink-0',
                                                    sidebarActionGlyph,
                                                )}
                                            />
                                        </Button>
                                    }
                                    side={tooltipPlacement}
                                    align="center"
                                    sideOffset={4}
                                    content={tagPageTooltip}
                                />
                            </div>
                        ) : null}
                        {displayContext === 'sidebar' && (
                            <div
                                data-dashboard-mode-toggle="true"
                                data-sidebar-action="search"
                                className={'order-0 flex flex-col items-center'}
                            >
                                <LazyTooltip
                                    render={
                                        <Button
                                            onMouseEnter={() =>
                                                logic.setHoveredMode('search')
                                            }
                                            onMouseLeave={() =>
                                                logic.setHoveredMode(null)
                                            }
                                            onClick={(event) =>
                                                logic.clickModeButton(
                                                    'search',
                                                    {
                                                        shiftKey:
                                                            event.shiftKey,
                                                        showsClose:
                                                            searchButtonShowsClose,
                                                    },
                                                )
                                            }
                                            variant={'ghost'}
                                            size={sidebarActionSize}
                                            aria-label={
                                                searchButtonShowsClose
                                                    ? 'Hide Search'
                                                    : 'My Library'
                                            }
                                            aria-pressed={searchIsActive}
                                        >
                                            {searchButtonShowsClose ? (
                                                <XIcon
                                                    className={cn(
                                                        'shrink-0',
                                                        sidebarActionGlyph,
                                                    )}
                                                />
                                            ) : (
                                                <SearchIcon
                                                    className={cn(
                                                        'shrink-0',
                                                        sidebarActionGlyph,
                                                    )}
                                                />
                                            )}
                                        </Button>
                                    }
                                    side={tooltipPlacement}
                                    align="center"
                                    sideOffset={4}
                                    content={
                                        searchButtonShowsClose
                                            ? 'Hide Search'
                                            : searchTooltip
                                    }
                                />
                            </div>
                        )}
                        {showAskAction ? (
                            <div
                                data-dashboard-mode-toggle="true"
                                data-sidebar-action="ask"
                                className={
                                    displayContext === 'sidebar'
                                        ? 'order-4 flex flex-col items-center'
                                        : 'contents'
                                }
                            >
                                <LazyTooltip
                                    render={
                                        <Button
                                            onMouseEnter={() =>
                                                logic.setHoveredMode('ask')
                                            }
                                            onMouseLeave={() =>
                                                logic.setHoveredMode(null)
                                            }
                                            onClick={(event) =>
                                                logic.clickModeButton('ask', {
                                                    shiftKey: event.shiftKey,
                                                    showsClose:
                                                        askButtonShowsClose,
                                                })
                                            }
                                            variant={'ghost'}
                                            size={sidebarActionSize}
                                            aria-label={
                                                askButtonShowsClose
                                                    ? 'Hide Ask AI'
                                                    : 'Ask AI'
                                            }
                                            aria-pressed={askIsActive}
                                        >
                                            {askButtonShowsClose ? (
                                                <XIcon
                                                    className={cn(
                                                        'shrink-0',
                                                        sidebarActionGlyph,
                                                    )}
                                                />
                                            ) : (
                                                <BotIcon
                                                    className={cn(
                                                        'shrink-0',
                                                        sidebarActionGlyph,
                                                    )}
                                                />
                                            )}
                                        </Button>
                                    }
                                    side={tooltipPlacement}
                                    align="center"
                                    sideOffset={4}
                                    content={
                                        askButtonShowsClose
                                            ? 'Hide Ask AI'
                                            : askTooltip
                                    }
                                />
                            </div>
                        ) : null}
                        {sidebarShellState ? (
                            <div
                                data-sidebar-action="notes"
                                className={
                                    displayContext === 'sidebar'
                                        ? 'order-2 flex flex-col items-center'
                                        : 'contents'
                                }
                            >
                                <LazyTooltip
                                    render={
                                        <Button
                                            onClick={() => {
                                                if (
                                                    closeActiveMobileSidebarRouteOnRepeat(
                                                        'notes',
                                                    )
                                                ) {
                                                    return
                                                }
                                                context.events.emitDetached({
                                                    type: 'dashboardRouteRequested',
                                                    route: 'notes',
                                                })
                                            }}
                                            variant={'ghost'}
                                            size={sidebarActionSize}
                                            aria-label="Show notes"
                                            aria-pressed={notesIsActive}
                                        >
                                            <CommentIcon
                                                className={cn(
                                                    'shrink-0',
                                                    sidebarActionGlyph,
                                                    pageHasNotes &&
                                                        'fill-current/30',
                                                )}
                                            />
                                        </Button>
                                    }
                                    side={tooltipPlacement}
                                    align="center"
                                    sideOffset={4}
                                    content={notesTooltip}
                                />
                            </div>
                        ) : null}
                        {sidebarShellState?.canShowTranscript ? (
                            <div
                                data-sidebar-action="transcript"
                                className={
                                    displayContext === 'sidebar'
                                        ? 'order-5 flex flex-col items-center'
                                        : 'contents'
                                }
                            >
                                <LazyTooltip
                                    render={
                                        <Button
                                            onClick={() => {
                                                if (
                                                    closeActiveMobileSidebarRouteOnRepeat(
                                                        'transcript',
                                                    )
                                                ) {
                                                    return
                                                }
                                                context.events.emitDetached({
                                                    type: 'dashboardRouteRequested',
                                                    route: 'transcript',
                                                    transcriptContent:
                                                        sidebarShellState.transcriptContent,
                                                })
                                            }}
                                            variant={'ghost'}
                                            size={sidebarActionSize}
                                            aria-label="Show transcript"
                                            aria-pressed={transcriptIsActive}
                                        >
                                            <AudioLinesIcon
                                                className={cn(
                                                    'shrink-0',
                                                    sidebarActionGlyph,
                                                )}
                                            />
                                        </Button>
                                    }
                                    side={tooltipPlacement}
                                    align="center"
                                    sideOffset={4}
                                    content={'Transcript'}
                                />
                            </div>
                        ) : null}
                    </div>
                </div>
                <div
                    className={cn(
                        'flex shrink-0 flex-col items-center',
                        displayContext === 'sidebar' ? 'gap-1' : 'gap-1.5',
                    )}
                >
                    {sidebarToggleClosesRoute ? (
                        <div
                            data-dashboard-sidebar-toggle="true"
                            className={cn(
                                'flex items-center justify-center',
                                sidebarActionFootprint ?? 'w-10 min-h-8',
                            )}
                        >
                            <LazyTooltip
                                render={
                                    <Button
                                        onClick={onCloseActiveSidebarRoute}
                                        variant={'ghost'}
                                        size={sidebarActionSize}
                                        aria-label="Close route"
                                    >
                                        <XIcon
                                            className={cn(
                                                'shrink-0',
                                                sidebarActionGlyph,
                                            )}
                                        />
                                    </Button>
                                }
                                side={tooltipPlacement}
                                align="center"
                                sideOffset={4}
                                content={'Close route'}
                            />
                        </div>
                    ) : null}
                    {!isMobileSidebarContext ? (
                        <div
                            data-kindle-import-attention={
                                shouldShowKindleImportAlert ? 'true' : undefined
                            }
                            className={cn(
                                'relative flex items-center justify-center',
                                sidebarActionFootprint ?? 'w-10 min-h-10',
                            )}
                        >
                            <LazyTooltip
                                render={
                                    <Button
                                        onClick={logic.toggleDownloadMenu}
                                        variant={'ghost'}
                                        size="icon-xl"
                                        aria-label="Integrations"
                                        aria-expanded={state.isDownloadMenuOpen}
                                        aria-pressed={state.isDownloadMenuOpen}
                                        ref={setDownloadTargetElement}
                                    >
                                        {shouldShowIntegrationsLoading ? (
                                            <Spinner
                                                role="status"
                                                aria-label="Loading"
                                            />
                                        ) : undefined}
                                        {!shouldShowIntegrationsLoading ? (
                                            <PuzzleIcon className="shrink-0 size-4.5 sm:size-4" />
                                        ) : null}
                                    </Button>
                                }
                                side={tooltipPlacement}
                                align="center"
                                sideOffset={4}
                                content={
                                    shouldShowIntegrationsLoading
                                        ? 'Kindle books & highlights syncing...'
                                        : 'Integrations'
                                }
                            />
                            {shouldShowKindleImportAlert && (
                                <span
                                    aria-hidden="true"
                                    className={
                                        'absolute top-1 right-1 size-2 bg-destructive pointer-events-none'
                                    }
                                />
                            )}
                        </div>
                    ) : null}
                    {displayContext === 'sidebar' &&
                    sidebarShellState &&
                    !isMobileSidebarContext ? (
                        <div className={'flex flex-col items-center gap-1.5'}>
                            {sidebarShellState.canToggleSideBySide ? (
                                <LazyTooltip
                                    render={
                                        <Button
                                            onClick={() =>
                                                context.events.emitDetached({
                                                    type: 'dashboardSidebarDisplayModeToggleRequested',
                                                })
                                            }
                                            variant={'ghost'}
                                            size={sidebarActionSize}
                                            aria-label={
                                                sidebarShellState.displayMode ===
                                                'overlay'
                                                    ? 'Lock side-by-side view'
                                                    : 'Use overlay view'
                                            }
                                        >
                                            {sidebarShellState.displayMode ===
                                            'overlay' ? (
                                                <Columns2Icon
                                                    className={cn(
                                                        'shrink-0',
                                                        sidebarActionGlyph,
                                                    )}
                                                />
                                            ) : (
                                                <BookOpenIcon
                                                    className={cn(
                                                        'shrink-0',
                                                        sidebarActionGlyph,
                                                    )}
                                                />
                                            )}
                                        </Button>
                                    }
                                    side={tooltipPlacement}
                                    align="center"
                                    sideOffset={4}
                                    content={
                                        sidebarShellState.displayMode ===
                                        'overlay'
                                            ? 'Lock side-by-side view'
                                            : 'Use overlay view'
                                    }
                                />
                            ) : null}
                            {sidebarShellState.showBlockPageAction !== false ? (
                                <LazyTooltip
                                    render={
                                        <Button
                                            onClick={() =>
                                                context.events.emitDetached({
                                                    type: 'dashboardRouteRequested',
                                                    route: 'settings',
                                                    settingsSearchQuery:
                                                        'blocklist',
                                                })
                                            }
                                            variant={'ghost'}
                                            size={sidebarActionSize}
                                            aria-label="Block page"
                                        >
                                            <BanIcon
                                                className={cn(
                                                    'shrink-0',
                                                    sidebarActionGlyph,
                                                )}
                                            />
                                        </Button>
                                    }
                                    side={tooltipPlacement}
                                    align="center"
                                    sideOffset={4}
                                    content={'Block page'}
                                />
                            ) : null}
                        </div>
                    ) : null}
                    {!isMobileSidebarContext &&
                        (state.isDownloadMenuOpen ||
                            state.hasDownloadMenuMounted) &&
                        downloadTargetElement && (
                            <Popover
                                {...popoverBinding2.rootProps}
                                modal={false}
                            >
                                <PopoverPopup
                                    anchor={downloadTargetElement}
                                    {...popoverBinding2.positionProps}
                                    portalProps={popoverBinding2.portalProps}
                                    {...popoverBinding2.popupProps}
                                    {...popoverBinding2.focusProps}
                                    style={{
                                        width: shouldShowKindleImportAlert
                                            ? 280
                                            : 220,
                                    }}
                                >
                                    <div aria-label={'Integrations'}>
                                        {shouldShowKindleImportAlert ? (
                                            <Alert
                                                role="status"
                                                variant="info"
                                                className={'flex flex-col'}
                                            >
                                                <AlertTitle>
                                                    Kindle sync needs attention
                                                </AlertTitle>
                                                <AlertDescription>
                                                    {
                                                        state.kindleImportAttentionMessage
                                                    }
                                                </AlertDescription>
                                                <AlertActions>
                                                    <Button
                                                        type="button"
                                                        onClick={() => {
                                                            void logic.startKindleImportLogin()
                                                        }}
                                                        variant={'default'}
                                                        size="sm"
                                                    >
                                                        {<>Reconnect</>}
                                                    </Button>
                                                    <Button
                                                        type="button"
                                                        onClick={() => {
                                                            logic.dismissKindleImportAlert()
                                                        }}
                                                        variant={'outline'}
                                                        size="sm"
                                                    >
                                                        {<>Dismiss</>}
                                                    </Button>
                                                </AlertActions>
                                            </Alert>
                                        ) : null}
                                        {integrationMenuItems.map(
                                            (item, index) => (
                                                <LazyTooltip
                                                    render={
                                                        <Button
                                                            key={
                                                                item.id ?? index
                                                            }
                                                            variant="ghost"
                                                            disabled={
                                                                item.disabled
                                                            }
                                                            aria-label={
                                                                item.ariaLabel
                                                            }
                                                            title={item.title}
                                                            data-testid={
                                                                item.testId
                                                            }
                                                            onClick={
                                                                item.onClick
                                                            }
                                                            aria-pressed={
                                                                item.selected
                                                            }
                                                            className="w-full justify-start"
                                                            render={
                                                                item.href ? (
                                                                    // oxlint-disable-next-line jsx-a11y/anchor-has-content -- Base UI Button injects its children into the render anchor
                                                                    <a
                                                                        href={
                                                                            item.href
                                                                        }
                                                                        target={
                                                                            item.target
                                                                        }
                                                                        rel={
                                                                            item.rel
                                                                        }
                                                                        aria-label={
                                                                            item.ariaLabel ??
                                                                            item.title
                                                                        }
                                                                    />
                                                                ) : undefined
                                                            }
                                                        >
                                                            <>
                                                                {item.iconComponent ??
                                                                    (item.icon ? (
                                                                        <SourceIcon
                                                                            icon={
                                                                                item.icon
                                                                            }
                                                                            originalImage={
                                                                                item.iconOriginalImage
                                                                            }
                                                                            className="size-4.5! sm:size-4! object-contain"
                                                                        />
                                                                    ) : null)}
                                                                <span>
                                                                    {item.content ??
                                                                        item.label}
                                                                </span>
                                                                {
                                                                    item.endAdornment
                                                                }
                                                            </>
                                                        </Button>
                                                    }
                                                    disabled={
                                                        !item.tooltipContent
                                                    }
                                                    key={item.id ?? index}
                                                    side="top"
                                                    align="center"
                                                    sideOffset={4}
                                                    content={
                                                        item.tooltipContent
                                                    }
                                                />
                                            ),
                                        )}
                                    </div>
                                </PopoverPopup>
                            </Popover>
                        )}
                    {!isMobileSidebarContext ? (
                        <div className={'flex'}>
                            <LazyTooltip
                                render={
                                    <Button
                                        onClick={logic.toggleThemeSelector}
                                        variant={'ghost'}
                                        size="icon-xl"
                                        aria-label="Change theme"
                                        aria-expanded={
                                            state.isThemeSelectorOpen
                                        }
                                        aria-pressed={state.isThemeSelectorOpen}
                                        ref={setThemeSelectorTargetElement}
                                    >
                                        {currentColorTheme === 'light' ? (
                                            <SunIcon className="shrink-0 size-4.5 sm:size-4" />
                                        ) : (
                                            <MoonIcon className="shrink-0 size-4.5 sm:size-4" />
                                        )}
                                    </Button>
                                }
                                side={tooltipPlacement}
                                align="center"
                                sideOffset={4}
                                content={'Theme'}
                            />
                            {(state.isThemeSelectorOpen ||
                                state.hasThemeSelectorMounted) &&
                                themeSelectorTargetElement && (
                                    <Popover
                                        {...popoverBinding3.rootProps}
                                        modal={false}
                                    >
                                        <PopoverPopup
                                            tooltipStyle
                                            anchor={themeSelectorTargetElement}
                                            {...popoverBinding3.positionProps}
                                            portalProps={
                                                popoverBinding3.portalProps
                                            }
                                            {...popoverBinding3.popupProps}
                                            {...popoverBinding3.focusProps}
                                        >
                                            <ThemePreferenceSwitch
                                                value={currentThemePreference}
                                                onValueChange={(value) =>
                                                    logic.selectThemePreference(
                                                        value,
                                                        THEME_PREFERENCE_OPTIONS.map(
                                                            (option) => ({
                                                                value: option,
                                                            }),
                                                        ),
                                                        currentThemePreference,
                                                    )
                                                }
                                            />
                                        </PopoverPopup>
                                    </Popover>
                                )}
                        </div>
                    ) : null}
                    {isAuthenticated && !isMobileSidebarContext ? (
                        <LazyTooltip
                            render={
                                <Button
                                    onClick={onOpenSettings}
                                    onMouseEnter={() =>
                                        preloadSettingsUI(
                                            context.bgModules.errorHandling,
                                        )
                                    }
                                    onFocus={() =>
                                        preloadSettingsUI(
                                            context.bgModules.errorHandling,
                                        )
                                    }
                                    variant={'ghost'}
                                    size="icon-xl"
                                    aria-label="Settings"
                                    aria-pressed={settingsIsActive}
                                >
                                    {
                                        <SettingsIcon className="shrink-0 size-4.5 sm:size-4" />
                                    }
                                </Button>
                            }
                            side={tooltipPlacement}
                            align="center"
                            sideOffset={4}
                            content={'Settings'}
                        />
                    ) : null}
                    {showAccountActions &&
                    isAuthenticated &&
                    !isMobileSidebarContext ? (
                        <LazyTooltip
                            render={
                                <Button
                                    onClick={handleOpenHelpChat}
                                    loading={state.helpChatState === 'running'}
                                    variant={'ghost'}
                                    size="icon-xl"
                                    aria-label={
                                        state.isHelpChatOpen
                                            ? 'Close chat'
                                            : 'Chat with us'
                                    }
                                >
                                    {state.isHelpChatOpen ? (
                                        <XIcon className="shrink-0 size-4.5 sm:size-4" />
                                    ) : (
                                        <MessagesSquareIcon className="shrink-0 size-4.5 sm:size-4" />
                                    )}
                                </Button>
                            }
                            side={tooltipPlacement}
                            align="center"
                            sideOffset={4}
                            content={
                                state.isHelpChatOpen
                                    ? 'Close chat'
                                    : 'Chat with us'
                            }
                        />
                    ) : null}
                    {showAccountActions && isAuthenticated ? (
                        <LazyTooltip
                            render={
                                <Button
                                    onClick={() => {
                                        void context.globalLogic.requestUpgradeFlow(
                                            {
                                                source: 'dashboard-action-bar-credits',
                                            },
                                        )
                                    }}
                                    variant={'ghost'}
                                    size={
                                        displayContext === 'sidebar'
                                            ? 'icon-xl'
                                            : 'sm'
                                    }
                                    aria-label={`${creditsLabel} left`}
                                >
                                    <span className="text-xs">
                                        {creditsCompactLabel}
                                    </span>
                                </Button>
                            }
                            side={tooltipPlacement}
                            align="center"
                            sideOffset={4}
                            content={
                                isLowOnCredits
                                    ? `${creditsLabel} left. Credits are running low`
                                    : `${creditsLabel} left`
                            }
                        />
                    ) : null}
                    {shouldShowAccountSlot ? (
                        <LazyTooltip
                            render={
                                <Button
                                    type="button"
                                    aria-label="Open account menu"
                                    aria-expanded={state.isProfileMenuOpen}
                                    onMouseDown={(event) =>
                                        event.preventDefault()
                                    }
                                    onClick={logic.toggleProfileMenu}
                                    ref={setProfileTargetElement}
                                    variant={'ghost'}
                                    size={
                                        displayContext === 'sidebar'
                                            ? 'icon-xl'
                                            : 'icon'
                                    }
                                    aria-pressed={state.isProfileMenuOpen}
                                    disabled={isAccountAvatarLoading}
                                >
                                    <Avatar>
                                        <AvatarImage
                                            src={userAvatarSrc ?? undefined}
                                            alt={
                                                userName ??
                                                userEmail ??
                                                'Account'
                                            }
                                            onLoadingStatusChange={(status) =>
                                                logic.setAccountAvatarImageStatus(
                                                    userAvatarSrc,
                                                    status,
                                                )
                                            }
                                        />
                                        {isAccountAvatarLoading ? (
                                            <Skeleton className="size-full" />
                                        ) : (
                                            <AvatarFallback>
                                                {(userName ?? userEmail ?? '?')
                                                    .slice(0, 1)
                                                    .toUpperCase()}
                                            </AvatarFallback>
                                        )}
                                    </Avatar>
                                </Button>
                            }
                            side={tooltipPlacement}
                            align="center"
                            sideOffset={4}
                            content={'Account'}
                        />
                    ) : null}
                    {isAuthenticated &&
                        (state.isProfileMenuOpen ||
                            state.hasProfileMenuMounted) &&
                        profileTargetElement && (
                            <MemexMenuOverlay
                                isOpen={state.isProfileMenuOpen}
                                targetRef={profileTargetElement}
                                placement={popoutPlacement}
                                offset={12}
                                onClose={logic.closeProfileMenu}
                                currentThemePreference={currentThemePreference}
                                featurebaseJwtToken={featurebaseJwtToken}
                                helpTheme={currentColorTheme}
                                privacyUrl={getHostedMemexUrl(
                                    `/privacy${legalPageQuery}`,
                                )}
                                onOpenSettings={onOpenSettings}
                                openChatWithUsInHelpView={
                                    displayContext === 'sidebar'
                                }
                                onSelectTheme={(option) => {
                                    void context.globalLogic.setColorThemePreference(
                                        option,
                                    )
                                }}
                                onLogout={onLogout}
                            />
                        )}
                </div>
                {state.isAddContentOpen && (
                    <DashboardAddContentOverlay
                        isMobile={isMobile}
                        logic={logic}
                        state={state}
                    />
                )}
                {state.isKindleInstallOverlayOpen && (
                    <DashboardKindleInstallOverlay
                        logic={logic}
                        state={state}
                    />
                )}
                {state.activeAgentPluginSetup != null && (
                    <DashboardAgentPluginSetupOverlay
                        isMobile={isMobile}
                        logic={logic}
                        state={state}
                    />
                )}
                {state.isKindleImportStartingOverlayOpen && (
                    <DashboardKindleImportStartingOverlay
                        logic={logic}
                        state={state}
                    />
                )}
                {state.isAutoTaggingManagerOpen && (
                    <AutoTaggingManagerOverlay
                        isOpen={state.isAutoTaggingManagerOpen}
                        initialCreateRule
                        renderAsBottomSheet={isMobile}
                        portalContainer={document.body}
                        renderTagPicker={TagPicker}
                        onClose={logic.closeAutoTaggingManager}
                    />
                )}
            </nav>
            {/* The progress popout opens on hover over the Add button and
                would cover the open Add menu's items. */}
            {dashboardImportProgress && !state.isAddContentMenuOpen ? (
                <DashboardImportProgressPopout
                    progress={dashboardImportProgress}
                    onToggleFailures={
                        context.globalLogic.toggleSaveContentBulkImportFailures
                    }
                    onHide={hideDashboardImportProgress}
                />
            ) : null}
        </>
    )
}
