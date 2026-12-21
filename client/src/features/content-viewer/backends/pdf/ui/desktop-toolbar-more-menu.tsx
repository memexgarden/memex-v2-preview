import { useOverlay } from '@/features/core/ui/components/overlay'
import { Button } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Popover, PopoverPopup } from '@/features/core/ui/coss/popover'
import { Separator } from '@/features/core/ui/coss/separator'
import type { PdfToolbarControls } from '../../../types'
import type { PdfNestedMenuSide } from '../../../ui/page-model'
import {
    PDF_SCROLL_STRATEGY_OPTIONS,
    PDF_SPREAD_MODE_OPTIONS,
    type PdfToolbarLogic,
} from '../../../ui/pdf-toolbar-logic'

type PdfDesktopMoreMenuProps = {
    isOpen: boolean
    isExportSubmenuOpen: boolean
    isPageSettingsMenuOpen: boolean
    nestedMenuSide: PdfNestedMenuSide
    anchorElement: HTMLElement | null
    exportMenuTriggerElement: HTMLElement | null
    pageSettingsMenuTriggerElement: HTMLElement | null
    menuZIndex: number
    pdfToolbarLogic: PdfToolbarLogic
    pdfToolbarControls: PdfToolbarControls
    downloading: boolean
    handleOriginalPdfDownload: () => Promise<void>
}

export function PdfDesktopMoreMenu({
    isOpen,
    isExportSubmenuOpen,
    isPageSettingsMenuOpen,
    nestedMenuSide,
    anchorElement,
    exportMenuTriggerElement,
    pageSettingsMenuTriggerElement,
    menuZIndex,
    pdfToolbarLogic,
    pdfToolbarControls,
    downloading,
    handleOriginalPdfDownload,
}: PdfDesktopMoreMenuProps) {
    const {
        setPdfExportMenuTriggerElement,
        setPdfPageSettingsMenuTriggerElement,
    } = pdfToolbarLogic
    const moreMenu = useOverlay({
        kind: 'popover',
        isOpen,
        targetRef: anchorElement,
        onClose: pdfToolbarLogic.closePdfToolbarMenus,
        zIndex: menuZIndex,
    })
    const exportMenu = useOverlay({
        kind: 'popover',
        isOpen: isExportSubmenuOpen,
        targetRef: exportMenuTriggerElement,
        onClose: () => pdfToolbarLogic.setIsPdfExportSubmenuOpen(false),
        zIndex: menuZIndex,
        offset: 0,
    })
    const pageSettingsMenu = useOverlay({
        kind: 'popover',
        isOpen: isPageSettingsMenuOpen,
        targetRef: pageSettingsMenuTriggerElement,
        onClose: () => pdfToolbarLogic.setIsPdfPageSettingsMenuOpen(false),
        zIndex: menuZIndex,
        offset: 0,
    })

    if (!isOpen) return null

    return (
        <Popover {...moreMenu.rootProps} modal={false}>
            <PopoverPopup
                anchor={anchorElement}
                {...moreMenu.positionProps}
                side="bottom"
                align="end"
                portalProps={moreMenu.portalProps}
                {...moreMenu.popupProps}
                {...moreMenu.focusProps}
                className="w-max"
            >
                <div
                    role="presentation"
                    onClick={(event) => event.stopPropagation()}
                    onMouseDown={(event) => event.stopPropagation()}
                    className="flex flex-col min-w-36"
                >
                    <Button
                        variant="ghost"
                        size="sm"
                        aria-label={'Open PDF'}
                        onClick={() =>
                            pdfToolbarLogic.runPdfViewerOption('openFileDialog')
                        }
                        className={cn('w-full')}
                    >
                        {'Open'}
                    </Button>
                    <Button
                        variant="ghost"
                        size="sm"
                        aria-label={'Close PDF'}
                        onClick={() =>
                            pdfToolbarLogic.runPdfViewerOption('closeDocument')
                        }
                        className={cn('w-full')}
                    >
                        {'Close'}
                    </Button>
                    <Separator className={cn('my-1')} />
                    <Button
                        variant="ghost"
                        size="sm"
                        aria-label={'Print PDF'}
                        onClick={() =>
                            pdfToolbarLogic.runPdfViewerOption(
                                'openPrintDialog',
                            )
                        }
                        className={cn('w-full')}
                    >
                        {'Print'}
                    </Button>
                    <Button
                        variant="ghost"
                        size="sm"
                        aria-label={'PDF security'}
                        onClick={() =>
                            pdfToolbarLogic.runPdfViewerOption(
                                'openSecurityDialog',
                            )
                        }
                        className={cn('w-full')}
                    >
                        {'Security'}
                    </Button>
                    <Button
                        variant="ghost"
                        size="sm"
                        aria-label={'Take PDF screenshot'}
                        onClick={() =>
                            pdfToolbarLogic.runPdfViewerOption(
                                'toggleScreenshotCapture',
                            )
                        }
                        className={cn('w-full')}
                    >
                        {'Screenshot'}
                    </Button>
                    <div
                        onFocus={(event) => {
                            pdfToolbarLogic.openPdfExportSubmenu(
                                event.currentTarget,
                            )
                        }}
                        onMouseEnter={(event) => {
                            pdfToolbarLogic.openPdfExportSubmenu(
                                event.currentTarget,
                            )
                        }}
                        className={cn('relative flex')}
                    >
                        <Button
                            variant="ghost"
                            size="sm"
                            loading={downloading}
                            aria-label={'Show export PDF options'}
                            ref={setPdfExportMenuTriggerElement}
                            onClick={(event) => {
                                pdfToolbarLogic.togglePdfExportSubmenu(
                                    event.currentTarget,
                                )
                            }}
                            className={cn('w-full relative')}
                        >
                            {'Export'}
                        </Button>
                        {isExportSubmenuOpen ? (
                            <Popover {...exportMenu.rootProps} modal={false}>
                                <PopoverPopup
                                    anchor={exportMenuTriggerElement}
                                    {...exportMenu.positionProps}
                                    side={nestedMenuSide}
                                    align="start"
                                    portalProps={exportMenu.portalProps}
                                    {...exportMenu.popupProps}
                                    {...exportMenu.focusProps}
                                    className="w-max"
                                >
                                    <div
                                        role="presentation"
                                        data-pdf-nested-menu-side={
                                            nestedMenuSide
                                        }
                                        onClick={(event) =>
                                            event.stopPropagation()
                                        }
                                        onMouseDown={(event) =>
                                            event.stopPropagation()
                                        }
                                        className="flex flex-col min-w-44"
                                    >
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            aria-label={'Download original PDF'}
                                            onClick={() => {
                                                void handleOriginalPdfDownload()
                                            }}
                                            className={cn('w-full')}
                                        >
                                            {'Original'}
                                        </Button>
                                    </div>
                                </PopoverPopup>
                            </Popover>
                        ) : null}
                    </div>
                    <div
                        onFocus={(event) => {
                            pdfToolbarLogic.openPdfPageSettingsMenu(
                                event.currentTarget,
                            )
                        }}
                        onMouseEnter={(event) => {
                            pdfToolbarLogic.openPdfPageSettingsMenu(
                                event.currentTarget,
                            )
                        }}
                        className={cn('relative flex')}
                    >
                        <Button
                            variant="ghost"
                            size="sm"
                            aria-label={'Show PDF page settings'}
                            ref={setPdfPageSettingsMenuTriggerElement}
                            onClick={(event) => {
                                pdfToolbarLogic.togglePdfPageSettingsMenu(
                                    event.currentTarget,
                                )
                            }}
                            className={cn('w-full relative')}
                        >
                            {'Page Settings'}
                        </Button>
                        {isPageSettingsMenuOpen ? (
                            <Popover
                                {...pageSettingsMenu.rootProps}
                                modal={false}
                            >
                                <PopoverPopup
                                    anchor={pageSettingsMenuTriggerElement}
                                    {...pageSettingsMenu.positionProps}
                                    side={nestedMenuSide}
                                    align="start"
                                    portalProps={pageSettingsMenu.portalProps}
                                    {...pageSettingsMenu.popupProps}
                                    {...pageSettingsMenu.focusProps}
                                    className="w-max"
                                >
                                    <div
                                        role="presentation"
                                        data-pdf-nested-menu-side={
                                            nestedMenuSide
                                        }
                                        onClick={(event) =>
                                            event.stopPropagation()
                                        }
                                        onMouseDown={(event) =>
                                            event.stopPropagation()
                                        }
                                        className="flex flex-col min-w-44"
                                    >
                                        <span className={cn('py-1 px-2 ')}>
                                            Spread Mode
                                        </span>
                                        {PDF_SPREAD_MODE_OPTIONS.map(
                                            ([mode, label]) => (
                                                <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    aria-pressed={
                                                        pdfToolbarControls
                                                            .pageSettings
                                                            .spreadMode === mode
                                                    }
                                                    aria-label={`Set ${label}`}
                                                    key={mode}
                                                    onClick={() => {
                                                        pdfToolbarControls.setSpreadMode(
                                                            mode,
                                                        )
                                                    }}
                                                    className={cn('w-full')}
                                                >
                                                    {label}
                                                </Button>
                                            ),
                                        )}
                                        <span className={cn('py-1 px-2 ')}>
                                            Scroll Layout
                                        </span>
                                        {PDF_SCROLL_STRATEGY_OPTIONS.map(
                                            ([strategy, label]) => (
                                                <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    aria-pressed={
                                                        pdfToolbarControls
                                                            .pageSettings
                                                            .scrollStrategy ===
                                                        strategy
                                                    }
                                                    aria-label={`Set ${label} scroll`}
                                                    key={strategy}
                                                    onClick={() => {
                                                        pdfToolbarControls.setScrollStrategy(
                                                            strategy,
                                                        )
                                                    }}
                                                    className={cn('w-full')}
                                                >
                                                    {label}
                                                </Button>
                                            ),
                                        )}
                                    </div>
                                </PopoverPopup>
                            </Popover>
                        ) : null}
                    </div>
                    <Separator className={cn('my-1')} />
                    <Button
                        variant="ghost"
                        size="sm"
                        aria-label={'Fullscreen PDF'}
                        onClick={() =>
                            pdfToolbarLogic.runPdfViewerOption(
                                'toggleFullscreen',
                            )
                        }
                        className={cn('w-full')}
                    >
                        {'Fullscreen'}
                    </Button>
                </div>
            </PopoverPopup>
        </Popover>
    )
}
