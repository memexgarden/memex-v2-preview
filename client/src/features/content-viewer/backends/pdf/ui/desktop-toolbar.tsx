import { Toolbar } from '@/features/core/ui/coss/toolbar'
import { Button } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { SourceIcon } from '@/features/icons/source-icon'
import { type PdfToolbarLogic } from '../../../ui/pdf-toolbar-logic'
import {
    PDF_EDIT_SHAPE_TOOLS,
    PDF_EDIT_TEXT_TOOLS,
    PDF_NAVIGATE_TOOL,
    type PdfToolsSheetColorOption,
    type PdfEditToolConfig,
} from '../tools-sheet'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import {
    BookmarkIcon,
    EllipsisIcon,
    PencilIcon,
    SearchIcon,
    XIcon,
    ZoomInIcon,
} from '@/features/icons'
import { PdfDesktopEditMenu } from './desktop-toolbar-edit-menu'
import { PdfDesktopMoreMenu } from './desktop-toolbar-more-menu'
import { PdfDesktopZoomMenu } from './desktop-toolbar-zoom-menu'

const PDF_MENU_Z_INDEX = 2147483647

type PdfDesktopToolbarProps = {
    shouldUseHoverInteractions: boolean
    pdfToolbarLogic: PdfToolbarLogic
    pdfNavigationLocked: boolean
    isTouchDevice: boolean
    activePdfEditTool: PdfEditToolConfig | null
    highlightColorOptions: PdfToolsSheetColorOption[]
    selectedPdfDrawingColor?: PdfToolsSheetColorOption
    selectedPdfActionColorValue: string
    downloading: boolean
    handleOriginalPdfDownload: () => Promise<void>
}

export function PdfDesktopToolbar({
    shouldUseHoverInteractions,
    pdfToolbarLogic,
    pdfNavigationLocked,
    isTouchDevice,
    activePdfEditTool,
    highlightColorOptions,
    selectedPdfDrawingColor,
    selectedPdfActionColorValue,
    downloading,
    handleOriginalPdfDownload,
}: PdfDesktopToolbarProps) {
    const {
        pdfZoomInput,
        pdfColorSelectionError,
        isPdfDrawingColorMenuOpen,
        isPdfZoomMenuOpen,
        isPdfDownloadMenuOpen,
        isPdfPageSettingsMenuOpen,
        isPdfExportSubmenuOpen,
        pdfNestedMenuSide,
        pdfToolbarControls,
        rememberedPdfZoomPercent,
        pdfDrawingControlElement,
        pdfZoomControlElement,
        pdfDownloadControlElement,
        pdfExportMenuTriggerElement,
        pdfPageSettingsMenuTriggerElement,
    } = useLogicState(pdfToolbarLogic)
    void pdfColorSelectionError
    const {
        setIsPdfDrawingColorMenuOpen,
        pdfChaptersControlRef,
        setPdfDrawingControlElement,
        setPdfZoomControlElement,
        setPdfDownloadControlElement,
        closePdfToolbarMenus,
    } = pdfToolbarLogic
    const pdfEditToolConfigs = [...PDF_EDIT_TEXT_TOOLS, ...PDF_EDIT_SHAPE_TOOLS]
    const currentPdfEditTool =
        activePdfEditTool ?? (isTouchDevice ? PDF_NAVIGATE_TOOL : null)
    const selectedPdfEditTool =
        activePdfEditTool ??
        pdfEditToolConfigs.find(
            (toolConfig) =>
                toolConfig.style != null &&
                toolConfig.style ===
                    pdfToolbarControls?.selectedTextMarkupStyle,
        ) ??
        null
    const pdfEditTriggerIcon =
        currentPdfEditTool?.icon ?? selectedPdfEditTool?.icon ?? PencilIcon
    const pdfEditTriggerTooltip = currentPdfEditTool
        ? currentPdfEditTool.label
        : 'Edit annotations'
    const pdfCurrentToolLabel =
        currentPdfEditTool?.label ?? selectedPdfEditTool?.label ?? 'None'

    if (!pdfToolbarControls) return null
    return (
        <div className="pointer-events-none absolute inset-x-12 top-2 z-10 flex justify-center">
            <Toolbar
                aria-label="PDF tools"
                className="pointer-events-auto flex-wrap items-center justify-center"
            >
                <div
                    ref={setPdfDrawingControlElement}
                    className={cn(
                        'relative inline-flex items-center shrink-0',
                        'gap-0',
                    )}
                >
                    <LazyTooltip
                        delay={0}
                        closeDelay={0}
                        render={
                            <span className="inline-flex items-center">
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    aria-pressed={
                                        isPdfDrawingColorMenuOpen ||
                                        selectedPdfEditTool != null
                                    }
                                    aria-label={'Open PDF annotation tools'}
                                    onClick={() =>
                                        pdfToolbarLogic.togglePdfDrawingColorMenu()
                                    }
                                    style={{
                                        ...({
                                            '--icon-background':
                                                selectedPdfActionColorValue,
                                        } as React.CSSProperties),
                                    }}
                                >
                                    <span
                                        style={{
                                            color: selectedPdfActionColorValue,
                                        }}
                                    >
                                        <SourceIcon icon={pdfEditTriggerIcon} />
                                    </span>
                                </Button>
                                {activePdfEditTool ? (
                                    <Button
                                        variant="ghost"
                                        size="icon-sm"
                                        aria-label={`Clear PDF ${activePdfEditTool.label} tool`}
                                        title="Clear annotation tool"
                                        onClick={(event) => {
                                            event.stopPropagation()
                                            setIsPdfDrawingColorMenuOpen(false)
                                            pdfToolbarControls?.setAnnotationTool(
                                                null,
                                            )
                                        }}
                                    >
                                        <XIcon className="shrink-0" />
                                    </Button>
                                ) : null}
                            </span>
                        }
                        disabled={!shouldUseHoverInteractions}
                        disableHoverablePopup
                        placement={'top'}
                        offset={4}
                        content={pdfEditTriggerTooltip}
                    />
                    <PdfDesktopEditMenu
                        isOpen={isPdfDrawingColorMenuOpen}
                        anchorElement={pdfDrawingControlElement}
                        menuZIndex={PDF_MENU_Z_INDEX}
                        shouldUseHoverInteractions={shouldUseHoverInteractions}
                        pdfToolbarLogic={pdfToolbarLogic}
                        pdfToolbarControls={pdfToolbarControls}
                        pdfNavigationLocked={pdfNavigationLocked}
                        isTouchDevice={isTouchDevice}
                        activePdfEditTool={activePdfEditTool}
                        pdfCurrentToolLabel={pdfCurrentToolLabel}
                        highlightColorOptions={highlightColorOptions}
                        selectedPdfDrawingColor={selectedPdfDrawingColor}
                    />
                </div>
                <div
                    ref={setPdfZoomControlElement}
                    className={cn(
                        'relative inline-flex items-center shrink-0',
                        'gap-0',
                    )}
                >
                    <LazyTooltip
                        delay={0}
                        closeDelay={0}
                        render={<span />}
                        disabled={!shouldUseHoverInteractions}
                        disableHoverablePopup
                        placement={'top'}
                        offset={4}
                        content={'Zoom'}
                    >
                        <Button
                            variant="secondary"
                            size="sm"
                            disabled={pdfNavigationLocked}
                            aria-pressed={isPdfZoomMenuOpen}
                            aria-label={'Open PDF zoom controls'}
                            onClick={() =>
                                pdfToolbarLogic.togglePdfZoomMenu(
                                    pdfNavigationLocked,
                                )
                            }
                        >
                            <ZoomInIcon className="shrink-0" />
                            {`${pdfToolbarControls?.zoomPercent ?? rememberedPdfZoomPercent}%`}
                        </Button>
                    </LazyTooltip>
                    <PdfDesktopZoomMenu
                        isOpen={isPdfZoomMenuOpen}
                        anchorElement={pdfZoomControlElement}
                        menuZIndex={PDF_MENU_Z_INDEX}
                        shouldUseHoverInteractions={shouldUseHoverInteractions}
                        pdfToolbarLogic={pdfToolbarLogic}
                        pdfToolbarControls={pdfToolbarControls}
                        pdfZoomInput={pdfZoomInput}
                        pdfNavigationLocked={pdfNavigationLocked}
                    />
                </div>
                <div
                    className={cn(
                        'relative inline-flex items-center shrink-0',
                        'gap-0',
                    )}
                >
                    <LazyTooltip
                        delay={0}
                        closeDelay={0}
                        render={
                            <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label={'Toggle PDF search'}
                                onClick={() =>
                                    pdfToolbarLogic.togglePdfSearchPanel()
                                }
                            >
                                <SearchIcon className="shrink-0" />
                            </Button>
                        }
                        disabled={!shouldUseHoverInteractions}
                        disableHoverablePopup
                        placement={'top'}
                        offset={4}
                        content={'Search'}
                    />
                </div>
                <div
                    ref={pdfChaptersControlRef}
                    className={cn(
                        'relative inline-flex items-center shrink-0',
                        'gap-0',
                    )}
                >
                    <LazyTooltip
                        delay={0}
                        closeDelay={0}
                        render={
                            <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label={'Show PDF chapters'}
                                onClick={() => {
                                    closePdfToolbarMenus()
                                    pdfToolbarControls?.toggleChapters()
                                }}
                            >
                                <BookmarkIcon className="shrink-0" />
                            </Button>
                        }
                        disabled={!shouldUseHoverInteractions}
                        disableHoverablePopup
                        placement={'top'}
                        offset={4}
                        content={'Chapters'}
                    />
                </div>
                <div
                    ref={setPdfDownloadControlElement}
                    className={cn(
                        'relative inline-flex items-center shrink-0',
                        'gap-0',
                    )}
                >
                    <LazyTooltip
                        delay={0}
                        closeDelay={0}
                        render={
                            <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-pressed={isPdfDownloadMenuOpen}
                                aria-label={'Open PDF more options'}
                                onClick={() =>
                                    pdfToolbarLogic.togglePdfDownloadMenuFromToolbar()
                                }
                            >
                                <EllipsisIcon className="shrink-0" />
                            </Button>
                        }
                        disabled={!shouldUseHoverInteractions}
                        disableHoverablePopup
                        placement={'top'}
                        offset={4}
                        content={'More'}
                    />
                    <PdfDesktopMoreMenu
                        isOpen={isPdfDownloadMenuOpen}
                        isExportSubmenuOpen={isPdfExportSubmenuOpen}
                        isPageSettingsMenuOpen={isPdfPageSettingsMenuOpen}
                        nestedMenuSide={pdfNestedMenuSide}
                        anchorElement={pdfDownloadControlElement}
                        exportMenuTriggerElement={pdfExportMenuTriggerElement}
                        pageSettingsMenuTriggerElement={
                            pdfPageSettingsMenuTriggerElement
                        }
                        menuZIndex={PDF_MENU_Z_INDEX}
                        pdfToolbarLogic={pdfToolbarLogic}
                        pdfToolbarControls={pdfToolbarControls}
                        downloading={downloading}
                        handleOriginalPdfDownload={handleOriginalPdfDownload}
                    />
                </div>
            </Toolbar>
        </div>
    )
}
