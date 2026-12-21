import { Logic } from '@app/common/features/core/logic/logic'
import { SETTINGS_CONFIG } from '@app/common/features/users/types'
import type { PdfTextMarkupStyle, PdfToolbarControls } from '../types'
import {
    PDF_ZOOM_DEFAULT_PERCENT,
    PDF_ZOOM_STEP_PERCENT,
    PDF_ZOOM_KEYBOARD_STEP_PERCENT,
    PDF_NESTED_MENU_MIN_WIDTH,
    PDF_NESTED_MENU_VIEWPORT_MARGIN,
    clampPdfZoomPercent,
    parsePdfZoomPercentInput,
    createRef,
} from './page-model'
import type {
    PdfNestedMenuSide,
    ContentViewerPageInputs,
    StateUpdater,
} from './page-model'
import type { ContentViewerPdfToolbarState } from './page-model'

export const PDF_SPREAD_MODE_OPTIONS: Array<
    [PdfToolbarControls['pageSettings']['spreadMode'], string]
> = [
    ['none', 'Single Page'],
    ['odd', 'Two Page (Odd)'],
    ['even', 'Two Page (Even)'],
]

export const PDF_SCROLL_STRATEGY_OPTIONS: Array<
    [PdfToolbarControls['pageSettings']['scrollStrategy'], string]
> = [
    ['vertical', 'Vertical'],
    ['horizontal', 'Horizontal'],
]

export interface ContentViewerPdfToolbarDependencies {
    /** The viewer page's current context. */
    getContext: () => ContentViewerPageInputs['context']
}

/** The PDF toolbar of the content viewer: its menus, zoom and annotation tools. */
export class PdfToolbarLogic extends Logic<
    ContentViewerPdfToolbarDependencies,
    ContentViewerPdfToolbarState
> {
    constructor(deps: ContentViewerPdfToolbarDependencies) {
        super({
            deps,
            initialState: {
                pdfZoomPercent: null,
                pdfZoomInput: `${PDF_ZOOM_DEFAULT_PERCENT}`,
                isPdfDrawingActive: false,
                isPdfManualImageActive: false,
                pdfDrawingColorId:
                    SETTINGS_CONFIG.highlightColors.localConfig.defaultColor,
                pdfColorSelectionError: null,
                isPdfDialogOpen: false,
                isPdfDrawingColorMenuOpen: false,
                isPdfManualImageColorMenuOpen: false,
                isPdfToolbarColorMenuOpen: false,
                isPdfZoomMenuOpen: false,
                isPdfDownloadMenuOpen: false,
                isPdfPageSettingsMenuOpen: false,
                isPdfExportSubmenuOpen: false,
                pdfNestedMenuSide: 'right',
                pdfToolbarControls: null,
                rememberedPdfZoomPercent: PDF_ZOOM_DEFAULT_PERCENT,
                pdfDrawingControlElement: null,
                pdfZoomControlElement: null,
                pdfDownloadControlElement: null,
                pdfExportMenuTriggerElement: null,
                pdfPageSettingsMenuTriggerElement: null,
            },
        })
    }

    private update<K extends keyof ContentViewerPdfToolbarState>(
        key: K,
        update: StateUpdater<ContentViewerPdfToolbarState[K]>,
    ) {
        const previous = this.state
        const current = previous[key]
        this.setState({
            [key]:
                typeof update === 'function'
                    ? (
                          update as (
                              value: ContentViewerPdfToolbarState[K],
                          ) => ContentViewerPdfToolbarState[K]
                      )(current)
                    : update,
        } as Pick<ContentViewerPdfToolbarState, K>)
        if (this.state !== previous) {
            this.onStateChange(previous)
        }
    }

    private onStateChange(previous: ContentViewerPdfToolbarState): void {
        const state = this.state
        if (
            previous.pdfZoomPercent !== state.pdfZoomPercent &&
            state.pdfZoomPercent != null
        ) {
            this.setPdfZoomInput(`${state.pdfZoomPercent}`)
            this.rememberPdfZoomPercent(state.pdfZoomPercent)
        }

        if (
            previous.pdfToolbarControls !== state.pdfToolbarControls &&
            state.pdfToolbarControls
        ) {
            this.rememberPdfZoomPercent(state.pdfToolbarControls.zoomPercent)
            this.setPdfZoomInput(`${state.pdfToolbarControls.zoomPercent}`)
        }
    }

    pdfManualImageControlRef = createRef<HTMLDivElement | null>(null)
    readonly pdfChaptersControlRef = createRef<HTMLDivElement | null>(null)
    pdfZoomPercentRef = createRef(PDF_ZOOM_DEFAULT_PERCENT)

    /** Turns off the PDF tools and closes the menus, when the viewer leaves a PDF. */
    resetPdfUi(): void {
        this.setIsPdfDrawingActive(false)
        this.setIsPdfManualImageActive(false)
        this.setIsPdfDrawingColorMenuOpen(false)
        this.setIsPdfManualImageColorMenuOpen(false)
        this.setIsPdfToolbarColorMenuOpen(false)
        this.setIsPdfZoomMenuOpen(false)
        this.setIsPdfDownloadMenuOpen(false)
        this.setIsPdfPageSettingsMenuOpen(false)
        this.setIsPdfExportSubmenuOpen(false)
        this.setPdfToolbarControls(null)
    }

    applyPdfZoomPercent(nextZoomPercent: number): void {
        const zoomAfter = clampPdfZoomPercent(nextZoomPercent)
        this.rememberPdfZoomPercent(zoomAfter)
        this.setPdfZoomPercent(zoomAfter)
    }

    /** Applies the typed zoom, or restores the field when it cannot apply. */
    applyPdfZoomInput(pdfNavigationLocked: boolean): void {
        if (pdfNavigationLocked) {
            this.setPdfZoomInput(`${this.pdfZoomPercentRef.current}`)
            return
        }
        const parsed = parsePdfZoomPercentInput(this.state.pdfZoomInput)
        if (parsed == null) {
            this.setPdfZoomInput(`${this.pdfZoomPercentRef.current}`)
            return
        }
        this.applyPdfZoomPercent(parsed)
    }

    /**
     * Arrow keys step the zoom (Shift for larger steps); Enter applies the typed
     * zoom to the viewer or restores the field.
     */
    handlePdfZoomInputKeyDown(
        event: {
            key: string
            shiftKey: boolean
            defaultPrevented: boolean
            nativeEvent: { isComposing: boolean }
            currentTarget: { value: string }
            preventDefault(): void
            stopPropagation(): void
        },
        pdfNavigationLocked: boolean,
    ): void {
        event.stopPropagation()
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            if (!pdfNavigationLocked) {
                event.preventDefault()
                const direction = event.key === 'ArrowUp' ? 1 : -1
                this.updatePdfZoomPercent(
                    direction *
                        (event.shiftKey
                            ? PDF_ZOOM_STEP_PERCENT
                            : PDF_ZOOM_KEYBOARD_STEP_PERCENT),
                    pdfNavigationLocked,
                )
            }
        }
        if (
            event.defaultPrevented ||
            event.nativeEvent.isComposing ||
            event.key !== 'Enter'
        ) {
            return
        }

        event.preventDefault()
        if (pdfNavigationLocked) {
            return
        }
        const parsed = parsePdfZoomPercentInput(event.currentTarget.value)
        if (parsed != null) {
            this.state.pdfToolbarControls?.requestZoom(parsed / 100)
            this.applyPdfZoomPercent(parsed)
        } else {
            this.setPdfZoomInput(`${this.pdfZoomPercentRef.current}`)
        }
    }

    updatePdfZoomPercent(delta: number, pdfNavigationLocked: boolean): void {
        if (pdfNavigationLocked) {
            return
        }
        this.applyPdfZoomPercent(this.pdfZoomPercentRef.current + delta)
    }

    closePdfToolbarMenus = (): void => {
        this.setIsPdfDrawingColorMenuOpen(false)
        this.setIsPdfManualImageColorMenuOpen(false)
        this.setIsPdfToolbarColorMenuOpen(false)
        this.setIsPdfZoomMenuOpen(false)
        this.setIsPdfDownloadMenuOpen(false)
        this.setIsPdfPageSettingsMenuOpen(false)
        this.setIsPdfExportSubmenuOpen(false)
    }

    /** Sets the nested menu side based on the space beside its trigger. */
    private updatePdfNestedMenuSide(trigger: Element): void {
        const triggerRect = trigger.getBoundingClientRect()
        const availableRight =
            window.innerWidth -
            PDF_NESTED_MENU_VIEWPORT_MARGIN -
            triggerRect.right
        const availableLeft = triggerRect.left - PDF_NESTED_MENU_VIEWPORT_MARGIN

        if (availableRight >= PDF_NESTED_MENU_MIN_WIDTH) {
            this.setPdfNestedMenuSide('right')
            return
        }

        this.setPdfNestedMenuSide(
            availableLeft > availableRight ? 'left' : 'right',
        )
    }

    openPdfExportSubmenu = (trigger: Element): void => {
        this.updatePdfNestedMenuSide(trigger)
        this.setIsPdfZoomMenuOpen(false)
        this.setIsPdfPageSettingsMenuOpen(false)
        this.setIsPdfExportSubmenuOpen(true)
    }

    togglePdfExportSubmenu = (trigger: Element): void => {
        if (this.state.isPdfExportSubmenuOpen) {
            this.setIsPdfExportSubmenuOpen(false)
            return
        }

        this.openPdfExportSubmenu(trigger)
    }

    openPdfPageSettingsMenu = (trigger: Element): void => {
        this.updatePdfNestedMenuSide(trigger)
        this.setIsPdfZoomMenuOpen(false)
        this.setIsPdfExportSubmenuOpen(false)
        this.setIsPdfPageSettingsMenuOpen(true)
    }

    togglePdfPageSettingsMenu = (trigger: Element): void => {
        if (this.state.isPdfPageSettingsMenuOpen) {
            this.setIsPdfPageSettingsMenuOpen(false)
            return
        }

        this.openPdfPageSettingsMenu(trigger)
    }

    openPdfAnnotationStyleMenu = (): void => {
        this.setIsPdfDrawingColorMenuOpen(true)
        this.setIsPdfManualImageColorMenuOpen(false)
        this.setIsPdfZoomMenuOpen(false)
        this.setIsPdfDownloadMenuOpen(false)
        this.setIsPdfPageSettingsMenuOpen(false)
        this.setIsPdfExportSubmenuOpen(false)
        this.setIsPdfToolbarColorMenuOpen(false)
    }

    setPdfDialogOpen = (isPdfDialogOpen: boolean): void => {
        if (this.state.isPdfDialogOpen !== isPdfDialogOpen) {
            this.setState({ isPdfDialogOpen })
        }
    }

    /**
     * Picks the PDF drawing color and keeps it as the default color. When the
     * default cannot be saved, the pick goes back to the previous color (the
     * viewer's tool colors follow it) and the failure shows at the colors.
     */
    applyPdfToolbarColorSelection = async (params: {
        colorId: number
        colorValue: string
    }): Promise<void> => {
        const previousColorId = this.state.pdfDrawingColorId
        this.setState({ pdfColorSelectionError: null })
        this.setPdfDrawingColorId(params.colorId)
        this.state.pdfToolbarControls?.setAnnotationColor(params.colorValue)
        const context = this.deps.getContext()
        try {
            await context.globalLogic.plugins?.settings?.updateHighlightDefaultColorLocal?.(
                params.colorId,
            )
        } catch (error) {
            // Only this pick goes back; a color picked since then stays.
            if (this.state.pdfDrawingColorId === params.colorId) {
                this.setPdfDrawingColorId(previousColorId)
                this.setState({
                    pdfColorSelectionError:
                        'The color could not be saved. Pick it again to try again.',
                })
            }
            context.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'Reader PDF annotation color',
                    errorClass: 'red',
                },
            })
        }
    }

    /** Picks a PDF edit tool, or the markup style of the selected highlight. */
    selectPdfEditTool(
        toolConfig: { id: string; style?: PdfTextMarkupStyle },
        isTouchDevice: boolean,
    ): void {
        const controls = this.state.pdfToolbarControls
        const tool = [
            ...(controls?.annotationTools ?? []),
            ...(controls?.shapeTools ?? []),
        ].find((candidate) => candidate.id === toolConfig.id)
        const shouldPatchSelectedTextMarkup =
            toolConfig.style != null &&
            controls?.selectedTextMarkupStyle != null
        if (!tool) {
            return
        }
        if (shouldPatchSelectedTextMarkup && toolConfig.style != null) {
            controls?.setSelectedTextMarkupStyle(toolConfig.style)
            if (isTouchDevice) {
                controls?.setAnnotationTool(tool.active ? null : tool.id)
            }
            return
        }
        controls?.setAnnotationTool(tool.active ? null : tool.id)
    }

    stepPdfZoom(direction: 1 | -1, pdfNavigationLocked: boolean): void {
        if (pdfNavigationLocked) {
            return
        }
        if (direction > 0) {
            this.state.pdfToolbarControls?.zoomIn()
        } else {
            this.state.pdfToolbarControls?.zoomOut()
        }
        if (!this.state.pdfToolbarControls) {
            this.updatePdfZoomPercent(
                direction * PDF_ZOOM_STEP_PERCENT,
                pdfNavigationLocked,
            )
        }
    }

    applyPdfZoomPreset(
        value: string | number,
        pdfNavigationLocked: boolean,
    ): void {
        if (pdfNavigationLocked) {
            return
        }
        this.state.pdfToolbarControls?.requestZoom(value)
    }

    openPdfFileDialog(): void {
        this.runPdfViewerOption('openFileDialog')
    }

    /**
     * Runs a PDF viewer option, or says that this document does not offer it.
     */
    runPdfViewerOption(
        option:
            | 'openFileDialog'
            | 'closeDocument'
            | 'openPrintDialog'
            | 'openSecurityDialog'
            | 'toggleScreenshotCapture'
            | 'toggleFullscreen',
    ): void {
        if (this.state.pdfToolbarControls?.[option]()) {
            return
        }
        this.deps.getContext().events.emitDetached({
            type: 'showError',
            errorCategory: 'yellow',
            message: 'This PDF option is unavailable for this document',
        })
    }

    togglePdfDrawingColorMenu(): void {
        this.setIsPdfZoomMenuOpen(false)
        this.setIsPdfDownloadMenuOpen(false)
        this.setIsPdfToolbarColorMenuOpen(false)
        this.setIsPdfManualImageColorMenuOpen(false)
        this.setIsPdfDrawingColorMenuOpen((open) => !open)
    }

    togglePdfZoomMenu(pdfNavigationLocked: boolean): void {
        if (pdfNavigationLocked) {
            return
        }
        this.setIsPdfDrawingColorMenuOpen(false)
        this.setIsPdfManualImageColorMenuOpen(false)
        this.setIsPdfToolbarColorMenuOpen(false)
        this.setIsPdfDownloadMenuOpen(false)
        this.setIsPdfZoomMenuOpen((open) => !open)
    }

    togglePdfSearchPanel(): void {
        this.setIsPdfDrawingColorMenuOpen(false)
        this.setIsPdfManualImageColorMenuOpen(false)
        this.setIsPdfToolbarColorMenuOpen(false)
        this.setIsPdfZoomMenuOpen(false)
        this.setIsPdfDownloadMenuOpen(false)
        this.state.pdfToolbarControls?.toggleSearchPanel()
    }

    togglePdfDownloadMenuFromToolbar(): void {
        this.setIsPdfDrawingColorMenuOpen(false)
        this.setIsPdfManualImageColorMenuOpen(false)
        this.setIsPdfToolbarColorMenuOpen(false)
        this.setIsPdfZoomMenuOpen(false)
        this.setIsPdfDownloadMenuOpen((open) => !open)
    }

    rememberPdfZoomPercent(percent: number): void {
        this.pdfZoomPercentRef.current = percent
        if (this.state.rememberedPdfZoomPercent !== percent) {
            this.setState({ rememberedPdfZoomPercent: percent })
        }
    }
    setPdfZoomPercent = (value: StateUpdater<number | null>) =>
        this.update('pdfZoomPercent', value)
    setPdfZoomInput = (value: StateUpdater<string>) =>
        this.update('pdfZoomInput', value)
    setIsPdfDrawingActive = (value: StateUpdater<boolean>) =>
        this.update('isPdfDrawingActive', value)
    setIsPdfManualImageActive = (value: StateUpdater<boolean>) =>
        this.update('isPdfManualImageActive', value)
    setPdfDrawingColorId = (value: StateUpdater<number>) =>
        this.update('pdfDrawingColorId', value)
    setIsPdfDrawingColorMenuOpen = (value: StateUpdater<boolean>) =>
        this.update('isPdfDrawingColorMenuOpen', value)
    setIsPdfManualImageColorMenuOpen = (value: StateUpdater<boolean>) =>
        this.update('isPdfManualImageColorMenuOpen', value)
    setIsPdfToolbarColorMenuOpen = (value: StateUpdater<boolean>) =>
        this.update('isPdfToolbarColorMenuOpen', value)
    setIsPdfZoomMenuOpen = (value: StateUpdater<boolean>) =>
        this.update('isPdfZoomMenuOpen', value)
    setIsPdfDownloadMenuOpen = (value: StateUpdater<boolean>) =>
        this.update('isPdfDownloadMenuOpen', value)
    setIsPdfPageSettingsMenuOpen = (value: StateUpdater<boolean>) =>
        this.update('isPdfPageSettingsMenuOpen', value)
    setIsPdfExportSubmenuOpen = (value: StateUpdater<boolean>) =>
        this.update('isPdfExportSubmenuOpen', value)
    setPdfNestedMenuSide = (value: StateUpdater<PdfNestedMenuSide>) =>
        this.update('pdfNestedMenuSide', value)
    setPdfToolbarControls = (value: StateUpdater<PdfToolbarControls | null>) =>
        this.update('pdfToolbarControls', value)

    private setAnchorElement<
        K extends
            | 'pdfDrawingControlElement'
            | 'pdfZoomControlElement'
            | 'pdfDownloadControlElement'
            | 'pdfExportMenuTriggerElement'
            | 'pdfPageSettingsMenuTriggerElement',
    >(key: K, element: ContentViewerPdfToolbarState[K]): void {
        if (this.state[key] !== element) {
            this.setState({ [key]: element } as Pick<
                ContentViewerPdfToolbarState,
                K
            >)
        }
    }
    setPdfDrawingControlElement = (element: HTMLDivElement | null) =>
        this.setAnchorElement('pdfDrawingControlElement', element)
    setPdfZoomControlElement = (element: HTMLDivElement | null) =>
        this.setAnchorElement('pdfZoomControlElement', element)
    setPdfDownloadControlElement = (element: HTMLDivElement | null) =>
        this.setAnchorElement('pdfDownloadControlElement', element)
    setPdfExportMenuTriggerElement = (element: HTMLButtonElement | null) =>
        this.setAnchorElement('pdfExportMenuTriggerElement', element)
    setPdfPageSettingsMenuTriggerElement = (
        element: HTMLButtonElement | null,
    ) => this.setAnchorElement('pdfPageSettingsMenuTriggerElement', element)
}
