import { Effect } from 'effect'
import { DomHost } from '@/features/core/logic/dom-host'
import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import { runTask } from '@app/common/features/core/logic/logic-task'
import { LatestRequest } from '@/features/cancellation'
import { toastManager } from '@/features/core/ui/coss/toast'
import { ConfirmationDialogLogic } from '@/features/core/ui/components/confirmation-dialog'
import type { DashboardRoute, ExtUIContextType } from '@/ui-scripts/types'
import type { UIThemePreference } from '@/utils/ui-theme-bootstrap'
import type { DashboardActionMode } from '../utils/dashboard-overlay-meta'
import {
    type DashboardImportProgressModel,
    isDashboardImportProgressFinished,
} from '../import-progress-model'
import type { KindleImportSettings } from '@app/common/features/books/kindle-import'
import {
    createFeatureFlagAccessContext,
    isFeatureFlagEnabled,
    KINDLE_IMPORT_FEATURE_FLAG_ID,
} from '@app/common/features/feature-flags'
import type { TagEntity } from '@app/common/features/page-interactions/types'
import { hasMemexExtensionInjection } from '@/features/auth/utils/has-extension-injection'
import type { AgentPluginId } from '@/features/external-agent-handoff/ui/agent-plugin-setup/logic'
import {
    FEATUREBASE_SUPPORT_CHAT_VISIBILITY_EVENT,
    type FeaturebaseSupportChatVisibilityDetail,
} from '@/features/help/utils/open-featurebase-chat'
import { AddContentShortcutController } from './add-content-shortcuts'
import {
    getKindleImportAttention,
    getKindleImportStatusState,
} from './kindle-import-status'

export interface DashboardActionBarState {
    hoveredMode: 'search' | 'ask' | null
    isSavePageButtonHovered: boolean
    isAddContentOpen: boolean
    isAddContentMenuOpen: boolean
    isHelpChatOpen: boolean
    helpChatState: TaskState
    helpChatError: string | null
    addContentText: string
    addContentSelectedTagIds: string[]
    isDownloadMenuOpen: boolean
    hasDownloadMenuMounted: boolean
    isThemeSelectorOpen: boolean
    hasThemeSelectorMounted: boolean
    activeAgentPluginSetup: AgentPluginId | null
    isProfileMenuOpen: boolean
    hasProfileMenuMounted: boolean
    /** The resolved account avatar src whose image finished loading or failed; until it matches the current src, the account slot shows its skeleton. */
    accountAvatarSettledSrc: string | null
    kindleImportNeedsAttention: boolean
    kindleImportAttentionMessage: string | null
    kindleImportAttentionKind: 'reauth' | 'unreachable' | null
    kindleImportAlertDismissed: boolean
    kindleImportAlertKey: string | null
    isKindleInstallOverlayOpen: boolean
    isKindleImportStartingOverlayOpen: boolean
    kindleImportStartError: string | null
    kindleImportStartState: TaskState
    kindleImportStatusState: TaskState
    kindleImportStatusError: string | null
    requestKindleImportSyncState: TaskState
    requestKindleImportSyncError: string | null
    isKindleImportConfigured: boolean
    isKindleImportSyncing: boolean
    kindleImportLastSyncAt: string | null
    kindleImportMarketplaceDomain: string | null
    kindleImportSyncsPerDay: number | null
    isAutoTaggingManagerOpen: boolean
}

export type DashboardActionBarDependencies = Pick<
    ExtUIContextType,
    'services' | 'globalLogic' | 'bgModules' | 'storage'
>

export const ADD_CONTENT_MENU_ACTIONS = [
    'openAddContent',
    'openAddContentFiles',
    'createAddContentView',
    'openAutoTaggingManager',
] as const

type AddContentMenuAction = (typeof ADD_CONTENT_MENU_ACTIONS)[number]

export interface DashboardActionBarProps extends Pick<
    ExtUIContextType,
    'events' | 'uiCapabilities'
> {
    /** The user's Kindle import config; a change re-syncs the Kindle state. */
    userKindleImportConfig?: KindleImportSettings | null
    /** The signed-in user's id; a user who arrives after mount gets the mount's Kindle import read. */
    userId?: string
    canUseKindleImport?: boolean
    hasInstalledExtension?: boolean
    activeRoute?: DashboardRoute
    isMobileSidebarContext?: boolean
    canOpenSideColumn?: boolean
    canUseAddContentShortcuts?: boolean
    dashboardImportProgress?: DashboardImportProgressModel | null
    onOpenFileDropOverlay?: () => void
    onCreateView?: () => void
    onCloseActiveSidebarRoute?: () => void
    onCloseMode?: (mode: DashboardActionMode) => void
    onSelectMode?: (
        mode: DashboardActionMode,
        options: { openInSideColumn: boolean; shiftKey?: boolean },
    ) => void
}

export class DashboardActionBarLogic extends Logic<
    DashboardActionBarDependencies & {
        /** Installs the add-content keyboard shortcuts while initialized. */
        connectsShortcuts?: boolean
        initialInputs: DashboardActionBarProps
    },
    DashboardActionBarState,
    never,
    { confirmation: ConfirmationDialogLogic }
> {
    private ready = false
    /** The user whose Kindle import status was read, so no user is read twice. */
    private kindleImportStatusUserId: string | null = null
    private kindleImportStatusRequestOwner = this.signal
    private kindleImportStatusRequest = new LatestRequest(
        this.kindleImportStatusRequestOwner,
    )
    private readonly addContentShortcuts =
        new AddContentShortcutController<AddContentMenuAction>({
            actions: ADD_CONTENT_MENU_ACTIONS,
            isAddContentMenuOpen: () => this.state.isAddContentMenuOpen,
            canUseAddContentShortcuts: () =>
                this.currentInputs.canUseAddContentShortcuts ?? false,
            getDashboardImportProgress: () =>
                this.currentInputs.dashboardImportProgress ?? null,
            selectAddContentMenuAction: (action) =>
                this.selectAddContentMenuAction(action),
            triggerAddContentButton: (progress) =>
                this.triggerAddContentButton(progress),
        })

    constructor(
        deps: DashboardActionBarDependencies & {
            initialInputs: DashboardActionBarProps
        },
    ) {
        const kindleSettings =
            deps.initialInputs.userId == null
                ? null
                : (deps.initialInputs.userKindleImportConfig ??
                  deps.globalLogic.plugins.settings.state.settings?.kindleImport
                      ?.config ??
                  null)
        const attention = getKindleImportAttention(kindleSettings)
        super({
            deps,

            plugins: {
                confirmation: () => new ConfirmationDialogLogic({}),
            },
            initialState: {
                hoveredMode: null,
                isSavePageButtonHovered: false,
                isAddContentOpen: false,
                isAddContentMenuOpen: false,
                isHelpChatOpen: false,
                helpChatState: 'pristine',
                helpChatError: null,
                addContentText: '',
                addContentSelectedTagIds: [],
                isDownloadMenuOpen: false,
                hasDownloadMenuMounted: false,
                isThemeSelectorOpen: false,
                hasThemeSelectorMounted: false,
                activeAgentPluginSetup: null,
                isProfileMenuOpen: false,
                hasProfileMenuMounted: false,
                accountAvatarSettledSrc: null,
                kindleImportNeedsAttention: attention != null,
                kindleImportAttentionMessage: attention?.message ?? null,
                kindleImportAttentionKind: attention?.kind ?? null,
                kindleImportAlertDismissed: false,
                kindleImportAlertKey: attention
                    ? `${attention.kind}:${attention.message}`
                    : null,
                isKindleInstallOverlayOpen: false,
                isKindleImportStartingOverlayOpen: false,
                kindleImportStartError: null,
                kindleImportStartState: 'pristine',
                kindleImportStatusState: 'pristine',
                kindleImportStatusError: null,
                requestKindleImportSyncState: 'pristine',
                requestKindleImportSyncError: null,
                ...getKindleImportStatusState(kindleSettings),
                isAutoTaggingManagerOpen: false,
            },
        })
    }

    protected onInputsChange(previous: DashboardActionBarProps): void {
        if (!this.ready) return
        const inputs = this.currentInputs
        if (
            this.deps.connectsShortcuts &&
            inputs.canUseAddContentShortcuts !==
                previous.canUseAddContentShortcuts
        ) {
            this.addContentShortcuts.sync()
        }
        if (
            this.getGlobalKindleImportSettings(
                previous.userKindleImportConfig,
            ) !==
            this.getGlobalKindleImportSettings(inputs.userKindleImportConfig)
        ) {
            this.syncKindleImportSettingsFromGlobalState()
        }
        if (inputs.userId !== previous.userId) {
            if (inputs.userId == null) {
                this.cancelKindleImportStatusRequest()
                this.kindleImportStatusUserId = null
            } else {
                this.readKindleImportStateForUser()
            }
        }
    }

    protected async onInitialize(): Promise<void> {
        const signal = this.signal
        if (this.kindleImportStatusRequestOwner !== signal) {
            this.kindleImportStatusRequestOwner = signal
            this.kindleImportStatusRequest = new LatestRequest(signal)
            if (this.state.kindleImportStatusState === 'running') {
                this.setState({
                    kindleImportStatusState: 'pristine',
                    kindleImportStatusError: null,
                })
            }
        }
        if (this.deps.connectsShortcuts) {
            this.addContentShortcuts.sync()
            this.registerCleanup(
                this.subscribe(() => {
                    if (signal.aborted) return
                    this.addContentShortcuts.sync()
                }),
            )
        }
        this.subscribeToKindleImportStatus(signal)
        // A restart can restore task state before onCleanup runs.
        signal.addEventListener(
            'abort',
            () => {
                this.kindleImportStatusRequest.cancel()
                if (this.state.kindleImportStatusState === 'running') {
                    this.kindleImportStatusUserId = null
                }
            },
            { once: true },
        )
        // Effect: the Featurebase messenger's open state lives outside React
        window.addEventListener(
            FEATUREBASE_SUPPORT_CHAT_VISIBILITY_EVENT,
            this.handleHelpChatVisibility,
            { signal },
        )
        this.registerCleanup(
            this.deps.globalLogic.plugins.settings.subscribe(() => {
                if (signal.aborted) return
                this.syncKindleImportSettingsFromGlobalState()
            }),
        )
        this.ready = true
        this.readKindleImportStateForUser()
        void this.deps.globalLogic
            .hydrateSaveContentBulkImportProgressFromCache()
            .catch((error) => {
                if (signal.aborted) return
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'Failed to hydrate bulk import progress',
                        errorClass: 'yellow',
                    },
                })
                this.deps.services.logger.error(
                    'Failed to hydrate bulk import progress',
                    { error },
                )
            })
    }

    private cancelKindleImportStatusRequest(): void {
        this.kindleImportStatusRequest.cancel()
        if (this.state.kindleImportStatusState === 'running') {
            this.setState({
                kindleImportStatusState: 'pristine',
                kindleImportStatusError: null,
            })
        }
    }

    private subscribeToKindleImportStatus(signal: AbortSignal): void {
        this.registerCleanup(
            this.deps.bgModules.kindleImport.events.listen((event) => {
                if (signal.aborted) return
                if (event.type === 'statusChanged') {
                    this.cancelKindleImportStatusRequest()
                    this.applyKindleImportStatus(event.state)
                }
            }),
        )
    }

    private async refreshKindleImportStatus(): Promise<void> {
        const userId = this.deps.globalLogic.state.user?.id
        if (!userId) {
            return
        }
        const requestSignal = this.kindleImportStatusRequest.start()
        if (requestSignal.aborted) {
            return
        }
        this.kindleImportStatusUserId = userId
        this.setState({
            kindleImportStatusState: 'running',
            kindleImportStatusError: null,
        })

        const outcome = await runTask({
            name: 'kindleImportStatus',
            signal: requestSignal,
            deps: this.deps,
            task: () =>
                Effect.tryPromise({
                    try: async () => {
                        const status =
                            await this.deps.bgModules.kindleImport.getStatus()
                        if (requestSignal.aborted) return
                        this.applyKindleImportStatus(status)
                    },
                    catch: (error) => error,
                }),
        })

        if (requestSignal.aborted || outcome.kind === 'interrupted') {
            return
        }

        if (outcome.kind === 'success') {
            this.setState({
                kindleImportStatusState: 'success',
                kindleImportStatusError: null,
            })
            return
        }

        const error =
            outcome.kind === 'error'
                ? outcome.error
                : new Error(outcome.message)
        this.deps.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: 'Failed to read the Kindle import status',
                errorClass: 'yellow',
            },
        })
        this.setState({
            kindleImportStatusState: 'error',
            kindleImportStatusError: outcome.message,
        })
    }

    /**
     * The profile carries the Kindle import settings, and status changes
     * arrive as events. Without profile settings the status is read, only
     * when the Kindle import beta is on for the user. Runs at mount and again
     * for a user who arrives after mount.
     */
    private readKindleImportStateForUser(): void {
        const user = this.deps.globalLogic.state.user
        if (user == null || user.id === this.kindleImportStatusUserId) {
            return
        }
        this.cancelKindleImportStatusRequest()
        if (this.syncKindleImportSettingsFromGlobalState()) {
            this.kindleImportStatusUserId = user.id
            return
        }
        const isKindleImportEnabled = isFeatureFlagEnabled({
            flagId: KINDLE_IMPORT_FEATURE_FLAG_ID,
            config: user.settings?.featureFlags?.config,
            context: createFeatureFlagAccessContext({
                user,
                runtimeConfig: this.deps.services.runtimeConfig,
            }),
        })
        if (isKindleImportEnabled) {
            void this.refreshKindleImportStatus()
        }
    }

    private applyKindleImportStatus(
        status: Awaited<
            ReturnType<
                DashboardActionBarDependencies['bgModules']['kindleImport']['getStatus']
            >
        >,
    ): void {
        this.applyKindleImportSettings(status.settings, {
            isSyncing: status.isSyncing,
            lastError: status.lastError,
            needsReauth: status.needsReauth,
        })
    }

    private syncKindleImportSettingsFromGlobalState(): KindleImportSettings | null {
        const userKindleImportConfig =
            this.currentInputs.userKindleImportConfig !== undefined
                ? this.currentInputs.userKindleImportConfig
                : this.deps.globalLogic.state.user?.settings?.kindleImport
                      ?.config
        const settings = this.getGlobalKindleImportSettings(
            userKindleImportConfig,
        )
        if (!settings) {
            return null
        }

        this.cancelKindleImportStatusRequest()
        this.applyKindleImportSettings(settings)
        return settings
    }

    private getGlobalKindleImportSettings(
        userKindleImportConfig: KindleImportSettings | null | undefined,
    ): KindleImportSettings | null {
        return (
            userKindleImportConfig ??
            this.deps.globalLogic.plugins.settings.state.settings?.kindleImport
                ?.config ??
            null
        )
    }

    private applyKindleImportSettings(
        settings: KindleImportSettings | null,
        fallback?: {
            isSyncing?: boolean
            lastError?: string | null
            needsReauth?: boolean
        },
    ): void {
        const attention = getKindleImportAttention(settings, fallback)
        const statusState = getKindleImportStatusState(settings, fallback)
        if (!attention) {
            this.setState({
                ...statusState,
                kindleImportNeedsAttention: false,
                kindleImportAttentionMessage: null,
                kindleImportAttentionKind: null,
                kindleImportAlertDismissed: false,
                kindleImportAlertKey: null,
            })
            return
        }

        const alertKey = `${attention.kind}:${attention.message}`
        this.setState({
            ...statusState,
            kindleImportNeedsAttention: true,
            kindleImportAttentionMessage: attention.message,
            kindleImportAttentionKind: attention.kind,
            kindleImportAlertDismissed:
                this.state.kindleImportAlertKey === alertKey
                    ? this.state.kindleImportAlertDismissed
                    : false,
            kindleImportAlertKey: alertKey,
        })
    }

    readonly downloadAnchor = new DomHost<HTMLElement>()

    readonly themeSelectorAnchor = new DomHost<HTMLElement>()

    readonly profileAnchor = new DomHost<HTMLElement>()

    /** The account avatar image's loading status for `src`: a finished load or a failed one ends the account slot's skeleton for that src. */
    setAccountAvatarImageStatus = (
        src: string | undefined,
        status: 'idle' | 'loading' | 'loaded' | 'error',
    ) => {
        const accountAvatarSettledSrc =
            src != null && (status === 'loaded' || status === 'error')
                ? src
                : null
        if (this.state.accountAvatarSettledSrc === accountAvatarSettledSrc) {
            return
        }

        this.setState({ accountAvatarSettledSrc })
    }

    readonly addContentMenuAnchor = new DomHost<HTMLElement>()

    selectAddContentMenuAction = (action: AddContentMenuAction): void => {
        this[action]()
    }

    private openAddContentFiles = (): void => {
        this.closeAddContentMenu()
        this.currentInputs.onOpenFileDropOverlay?.()
    }

    private createAddContentView = (): void => {
        this.closeAddContentMenu()
        this.currentInputs.onCreateView?.()
    }

    toggleAddContentMenu = () => {
        this.setState({
            isAddContentMenuOpen: !this.state.isAddContentMenuOpen,
            isDownloadMenuOpen: false,
            isProfileMenuOpen: false,
        })
    }

    triggerAddContentButton = (
        progress: DashboardImportProgressModel | null,
    ) => {
        if (isDashboardImportProgressFinished(progress)) {
            this.hideDashboardImportProgress()
            return
        }
        this.toggleAddContentMenu()
    }

    hideDashboardImportProgress = () => {
        this.deps.globalLogic.hideSaveContentBulkImportProgress()
    }

    clickSavePageButton = (params: {
        shiftKey: boolean
        showsDelete: boolean
    }) => {
        const { globalLogic } = this.deps
        if (params.shiftKey) {
            globalLogic.showCurrentWindowTabImportOverlay()
        } else if (params.showsDelete) {
            globalLogic.showDeletePageConfirmation()
        } else {
            this.currentInputs.events.emitDetached({
                type: 'dashboardPageSaveRequested',
            })
        }
    }

    closeActiveMobileSidebarRouteOnRepeat = (route: DashboardRoute) => {
        const {
            isMobileSidebarContext,
            activeRoute,
            onCloseActiveSidebarRoute,
        } = this.currentInputs
        if (
            !isMobileSidebarContext ||
            activeRoute !== route ||
            onCloseActiveSidebarRoute == null
        ) {
            return false
        }
        onCloseActiveSidebarRoute()
        return true
    }

    clickModeButton = (
        mode: DashboardActionMode,
        params: { shiftKey: boolean; showsClose: boolean },
    ) => {
        const route = mode === 'ask' ? 'agent-chat' : 'search'
        if (this.closeActiveMobileSidebarRouteOnRepeat(route)) {
            return
        }
        const { onCloseMode, onSelectMode, canOpenSideColumn } =
            this.currentInputs
        if (params.showsClose) {
            onCloseMode?.(mode)
            return
        }
        onSelectMode?.(mode, {
            openInSideColumn: canOpenSideColumn !== false && params.shiftKey,
            ...(params.shiftKey ? { shiftKey: true } : {}),
        })
    }

    /** With two options a click on the current one picks the other. */
    selectThemePreference = (
        value: string | undefined,
        options: { value: UIThemePreference }[],
        current: UIThemePreference,
    ) => {
        const selected = options.find(
            (option) => option.value === (value ?? current),
        )
        const next =
            selected != null &&
            options.length === 2 &&
            selected.value === current
                ? options.find((option) => option.value !== selected.value)
                : selected
        if (next == null) {
            return
        }
        void this.deps.globalLogic.setColorThemePreference(next.value)
        this.closeThemeSelector()
    }

    closeAddContentMenu = () => {
        if (!this.state.isAddContentMenuOpen) {
            return
        }

        this.setState({ isAddContentMenuOpen: false })
    }

    openAddContent = () => {
        this.setState({
            isAddContentOpen: true,
            isAddContentMenuOpen: false,
            isDownloadMenuOpen: false,
            isProfileMenuOpen: false,
        })
    }

    setAddContentText = (addContentText: string) => {
        this.setState({ addContentText })
    }

    selectAddContentTag = (tag: TagEntity) => {
        if (this.state.addContentSelectedTagIds.includes(tag.id)) {
            return
        }

        this.setState({
            addContentSelectedTagIds: [
                ...this.state.addContentSelectedTagIds,
                tag.id,
            ],
        })
    }

    removeAddContentTag = (tagId: string) => {
        this.setState({
            addContentSelectedTagIds:
                this.state.addContentSelectedTagIds.filter(
                    (selectedTagId) => selectedTagId !== tagId,
                ),
        })
    }

    confirmCloseAddContent = (): boolean => {
        const isDirty =
            this.state.addContentText.trim().length > 0 ||
            this.state.addContentSelectedTagIds.length > 0
        if (!isDirty) {
            return true
        }

        void this.plugins.confirmation
            .request('Discard links?')
            .then((confirmed) => {
                if (confirmed) this.closeAddContent()
            })
        return false
    }

    requestCloseAddContent = () => {
        if (this.confirmCloseAddContent()) this.closeAddContent()
    }

    closeAddContent = () => {
        this.setState({
            isAddContentOpen: false,
            addContentText: '',
            addContentSelectedTagIds: [],
        })
    }

    importAddContentUrls = () => {
        const urls = this.state.addContentText
            .split(/[,\n]/)
            .map((value) => value.trim())
            .filter(Boolean)

        if (urls.length === 0) {
            return
        }

        void this.deps.globalLogic
            .importDashboardUrls({
                urls,
                source: 'dashboard-manual',
                trigger: 'add-content',
                tagIds:
                    this.state.addContentSelectedTagIds.length > 0
                        ? this.state.addContentSelectedTagIds
                        : undefined,
            })
            .catch((error) => {
                this.deps.services.logger.error(
                    'Failed to import dashboard URLs',
                    { error },
                )
            })
        this.setState({
            isAddContentOpen: false,
            addContentText: '',
            addContentSelectedTagIds: [],
        })
    }

    toggleDownloadMenu = () => {
        const isDownloadMenuOpen = !this.state.isDownloadMenuOpen
        this.setState({
            isDownloadMenuOpen,
            hasDownloadMenuMounted: true,
            isProfileMenuOpen: false,
        })
    }

    closeDownloadMenu = () => {
        if (!this.state.isDownloadMenuOpen) {
            return
        }

        this.setState({ isDownloadMenuOpen: false })
    }

    toggleThemeSelector = () => {
        this.setState({
            isThemeSelectorOpen: !this.state.isThemeSelectorOpen,
            hasThemeSelectorMounted: true,
            isDownloadMenuOpen: false,
            isProfileMenuOpen: false,
        })
    }

    closeThemeSelector = () => {
        if (!this.state.isThemeSelectorOpen) {
            return
        }

        this.setState({ isThemeSelectorOpen: false })
    }

    openAgentPluginSetup = (agentPlugin: AgentPluginId) => {
        this.setState({
            activeAgentPluginSetup: agentPlugin,
            isDownloadMenuOpen: false,
        })
    }

    closeAgentPluginSetup = () => {
        this.setState({ activeAgentPluginSetup: null })
    }

    dismissKindleImportAlert = () => {
        this.setState({ kindleImportAlertDismissed: true })
    }

    openKindleInstallOverlay = () => {
        this.setState({
            isKindleInstallOverlayOpen: true,
            isKindleImportStartingOverlayOpen: false,
            kindleImportStartError: null,
            isDownloadMenuOpen: false,
        })
    }

    closeKindleInstallOverlay = () => {
        this.setState({ isKindleInstallOverlayOpen: false })
    }

    openKindleImportStartingOverlay = () => {
        this.setState({
            isKindleImportStartingOverlayOpen: true,
            kindleImportStartError: null,
            isKindleInstallOverlayOpen: false,
            isDownloadMenuOpen: false,
        })
    }

    setKindleImportStartError = (kindleImportStartError: string) => {
        this.setState({
            isKindleImportStartingOverlayOpen: true,
            kindleImportStartError,
            isKindleInstallOverlayOpen: false,
        })
    }

    closeKindleImportStartingOverlay = () => {
        this.setState({
            isKindleImportStartingOverlayOpen: false,
            kindleImportStartError: null,
        })
    }

    manualSyncKindleImport = () => {
        if (this.state.isKindleImportSyncing) {
            return
        }

        this.setState({ isKindleImportSyncing: true })
        void this.executeTask('requestKindleImportSync', async () => {
            try {
                await this.currentInputs.uiCapabilities.kindleImport.forceSync({
                    bgModules: this.deps.bgModules,
                    bridgeService: this.deps.services.kindleImportBridge,
                    marketplaceDomain:
                        this.state.kindleImportMarketplaceDomain ?? undefined,
                })
            } catch (error) {
                this.deps.services.logger.error(
                    'Failed to sync Kindle import',
                    { error },
                )
                this.setState({ isKindleImportSyncing: false })
                throw error
            }
        })
    }

    startKindleImportLogin = async () => {
        this.closeDownloadMenu()
        if (
            !(
                this.currentInputs.hasInstalledExtension ??
                hasMemexExtensionInjection()
            )
        ) {
            this.openKindleInstallOverlay()
            return
        }

        await this.executeTask('kindleImportStart', async () => {
            try {
                await this.currentInputs.uiCapabilities.kindleImport.startLoginFlow(
                    {
                        bgModules: this.deps.bgModules,
                        bridgeService: this.deps.services.kindleImportBridge,
                        marketplaceDomain:
                            this.state.kindleImportMarketplaceDomain ??
                            undefined,
                        syncsPerDay:
                            this.currentInputs.uiCapabilities.kindleImport
                                .defaultSyncsPerDay,
                    },
                )
            } catch (error) {
                this.deps.services.logger.error(
                    'Failed to start Kindle login flow',
                    { error },
                )
                this.setKindleImportStartError(
                    error instanceof Error
                        ? error.message
                        : 'Kindle import could not be started',
                )
                throw new Error(
                    error instanceof Error
                        ? error.message
                        : 'Kindle import could not be started',
                    { cause: error },
                )
            }
        })
    }

    toggleProfileMenu = () => {
        this.setState({
            isProfileMenuOpen: !this.state.isProfileMenuOpen,
            hasProfileMenuMounted: true,
            isDownloadMenuOpen: false,
        })
    }

    closeProfileMenu = () => {
        if (!this.state.isProfileMenuOpen) {
            return
        }

        this.setState({ isProfileMenuOpen: false })
    }

    openAutoTaggingManager = () => {
        this.setState({
            isAutoTaggingManagerOpen: true,
            isAddContentMenuOpen: false,
            isDownloadMenuOpen: false,
            isProfileMenuOpen: false,
        })
    }

    closeAutoTaggingManager = () => {
        this.setState({ isAutoTaggingManagerOpen: false })
    }

    setHoveredMode = (hoveredMode: 'search' | 'ask' | null) => {
        this.setState({ hoveredMode })
    }

    setSavePageButtonHovered = (isSavePageButtonHovered: boolean) => {
        this.setState({ isSavePageButtonHovered })
    }

    toggleHelpChat = async (params: {
        anchor: Element
        fallbackToHelpDesk: boolean
    }): Promise<void> => {
        await this.executeTask('helpChat', async () => {
            try {
                await this.currentInputs.uiCapabilities.supportChat.toggleSupportChat(
                    {
                        getCurrentUser: () =>
                            this.deps.bgModules.auth.getCurrentUser(),
                        fallbackToHelpDesk: params.fallbackToHelpDesk,
                        anchor: params.anchor,
                    },
                )
            } catch (error) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'Failed to open help chat',
                        errorClass: 'yellow',
                    },
                })
                if (!this.signal.aborted) {
                    toastManager.add({
                        type: 'error',
                        title: 'Could not open support chat',
                    })
                }
                throw error
            }
        })
    }

    private handleHelpChatVisibility = (event: Event): void => {
        const { isOpen } = (
            event as CustomEvent<FeaturebaseSupportChatVisibilityDetail>
        ).detail
        this.setState({ isHelpChatOpen: isOpen })
    }

    protected async onCleanup(): Promise<void> {
        this.ready = false
        this.kindleImportStatusRequest.cancel()
        this.addContentShortcuts.disconnect()
    }
}
