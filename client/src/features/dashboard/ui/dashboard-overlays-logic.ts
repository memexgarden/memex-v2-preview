import { DomHost } from '@/features/core/logic/dom-host'
import { Logic } from '@app/common/features/core/logic/logic'
import type { ExternalReferenceSearchRequest } from '@/features/editor/types'
import type { SettingsComponentHandle } from '@/features/settings/types'
import type { DashboardDisplayContext } from '../action-bar/layout'
import type { DashboardRouteActions } from '../types'
import type { DashboardOverlayType } from '../utils/dashboard-overlay-meta'

export interface DashboardOverlaysInputs {
    dashboardContext: DashboardDisplayContext
    onSidebarRouteClosed: (() => void) | undefined
    activeOverlayType: DashboardOverlayType | null
    dashboard: Pick<
        DashboardRouteActions,
        'setActiveRoute' | 'setShowNotes' | 'setShowSettings'
    >
    isNotesEditorDirty: () => boolean
    openSettingsRoute: () => void
    hasActiveSidebarRoute: () => boolean
    clearTranscriptContent: () => void
    setIsSettingsOverlayRequested: (value: boolean) => void
}

export interface DashboardOverlaysDeps {
    initialInputs: DashboardOverlaysInputs
}

export interface DashboardOverlaysState {
    isMobileAccountMenuOpen: boolean
    /** The account menu sheet fills the screen for its views other than the menu. */
    isMobileAccountMenuFullHeight: boolean
    referenceSearchRequest: ExternalReferenceSearchRequest | null
    showUnsavedSettingsPrompt: boolean
    isSavingSettingsBeforeClose: boolean
}

/**
 * The dashboard's overlays and dialogs: closing the active overlay, the
 * unsaved settings prompt, the account menu and the reference search.
 */
export class DashboardOverlaysLogic extends Logic<
    DashboardOverlaysDeps,
    DashboardOverlaysState
> {
    readonly dashboardContainer = new DomHost<HTMLDivElement>()
    readonly dashboardSidebarHost = new DomHost<HTMLDivElement>()
    readonly secondaryColumnSidebarHost = new DomHost<HTMLDivElement>()
    readonly mobileTopBarLeadingHost = new DomHost<HTMLDivElement>()
    readonly mobileTopBarTrailingHost = new DomHost<HTMLDivElement>()
    private settingsHandle: SettingsComponentHandle | null = null

    constructor(deps: DashboardOverlaysDeps) {
        super({
            deps,
            initialState: {
                isMobileAccountMenuOpen: false,
                isMobileAccountMenuFullHeight: false,
                referenceSearchRequest: null,
                showUnsavedSettingsPrompt: false,
                isSavingSettingsBeforeClose: false,
            },
        })
    }

    setSettingsHandle = (handle: SettingsComponentHandle | null): void => {
        this.settingsHandle = handle
    }

    setIsMobileAccountMenuOpen = (isOpen: boolean): void => {
        this.setState({
            isMobileAccountMenuOpen: isOpen,
            isMobileAccountMenuFullHeight: false,
        })
    }

    setIsMobileAccountMenuFullHeight = (isFullHeight: boolean): void => {
        this.setState({ isMobileAccountMenuFullHeight: isFullHeight })
    }

    setReferenceSearchRequest = (
        request: ExternalReferenceSearchRequest | null,
    ): void => {
        this.setState({ referenceSearchRequest: request })
    }

    closeReferenceSearch = (): void => {
        this.state.referenceSearchRequest?.onClose()
        this.setState({ referenceSearchRequest: null })
    }

    openSettingsFromMobileAccountMenu = (): void => {
        this.setIsMobileAccountMenuOpen(false)
        this.currentInputs.openSettingsRoute()
    }

    /**
     * Tells the host to close the sidebar dashboard's route. The sidebar
     * dashboard keeps its hidden routes mounted, so its state stays.
     */
    closeActiveSidebarRoute = (): void => {
        const { dashboardContext, onSidebarRouteClosed } = this.currentInputs
        if (
            dashboardContext !== 'sidebar' ||
            !this.currentInputs.hasActiveSidebarRoute()
        ) {
            return
        }
        onSidebarRouteClosed?.()
    }

    /** False when the overlay has unsaved edits; the prompt then opens. */
    shouldCloseActiveOverlay = (): boolean => {
        const activeOverlayType = this.currentInputs.activeOverlayType
        if (activeOverlayType === 'notes') {
            return !this.currentInputs.isNotesEditorDirty()
        }
        return (
            activeOverlayType !== 'settings' ||
            this.shouldCloseSettingsSurface()
        )
    }

    closeActiveOverlay = (): void => {
        const activeOverlayType = this.currentInputs.activeOverlayType
        const { dashboard } = this.currentInputs
        if (activeOverlayType === 'notes') {
            if (this.shouldCloseActiveOverlay()) {
                dashboard.setShowNotes(false)
            }
            return
        }
        if (activeOverlayType === 'settings') {
            if (this.shouldCloseSettingsSurface()) {
                this.closeSettings()
            }
        }
        if (activeOverlayType === 'transcript') {
            this.currentInputs.clearTranscriptContent()
            dashboard.setActiveRoute('search')
        }
    }

    closeUnsavedSettingsPrompt = (): void => {
        this.setState({ showUnsavedSettingsPrompt: false })
    }

    discardUnsavedSettingsAndClose = (): void => {
        this.setState({ showUnsavedSettingsPrompt: false })
        this.closeSettings()
    }

    saveUnsavedSettingsAndClose = async (): Promise<void> => {
        const settingsHandle = this.settingsHandle
        if (!settingsHandle) {
            this.discardUnsavedSettingsAndClose()
            return
        }
        this.setState({ isSavingSettingsBeforeClose: true })
        const didSave = await settingsHandle.saveUnsavedEdits()
        this.setState({ isSavingSettingsBeforeClose: false })
        if (!didSave) {
            return
        }
        this.discardUnsavedSettingsAndClose()
    }

    private shouldCloseSettingsSurface(): boolean {
        if (this.settingsHandle?.hasUnsavedEdits()) {
            this.setState({ showUnsavedSettingsPrompt: true })
            return false
        }
        return true
    }

    private closeSettings(): void {
        this.currentInputs.setIsSettingsOverlayRequested(false)
        this.currentInputs.dashboard.setShowSettings(false, {
            preserveNotes: this.currentInputs.dashboardContext === 'sidebar',
        })
    }
}
