import { useOverlay } from '@/features/core/ui/components/overlay'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { Button } from '@/features/core/ui/coss/button'
import { Input } from '@/features/core/ui/coss/input'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Popover, PopoverPopup } from '@/features/core/ui/coss/popover'
import { Separator } from '@/features/core/ui/coss/separator'
import { MinusIcon, PlusIcon } from '@/features/icons'
import type { PdfToolbarControls } from '../../../types'
import type { PdfToolbarLogic } from '../../../ui/pdf-toolbar-logic'

type PdfDesktopZoomMenuProps = {
    isOpen: boolean
    anchorElement: HTMLElement | null
    menuZIndex: number
    shouldUseHoverInteractions: boolean
    pdfToolbarLogic: PdfToolbarLogic
    pdfToolbarControls: PdfToolbarControls
    pdfZoomInput: string
    pdfNavigationLocked: boolean
}

export function PdfDesktopZoomMenu({
    isOpen,
    anchorElement,
    menuZIndex,
    shouldUseHoverInteractions,
    pdfToolbarLogic,
    pdfToolbarControls,
    pdfZoomInput,
    pdfNavigationLocked,
}: PdfDesktopZoomMenuProps) {
    const zoomMenu = useOverlay({
        kind: 'popover',
        isOpen,
        targetRef: anchorElement,
        onClose: () => pdfToolbarLogic.setIsPdfZoomMenuOpen(false),
        zIndex: menuZIndex,
    })

    if (!isOpen) return null

    const applyPdfZoomInput = () =>
        pdfToolbarLogic.applyPdfZoomInput(pdfNavigationLocked)

    return (
        <Popover {...zoomMenu.rootProps} modal={false}>
            <PopoverPopup
                anchor={anchorElement}
                {...zoomMenu.positionProps}
                side="bottom"
                align="center"
                portalProps={zoomMenu.portalProps}
                {...zoomMenu.popupProps}
                {...zoomMenu.focusProps}
                className="w-max"
            >
                <div
                    role="presentation"
                    className="flex flex-col w-56 p-2 gap-1"
                    onClick={(event) => event.stopPropagation()}
                    onMouseDown={(event) => event.stopPropagation()}
                >
                    <div className={cn('flex items-center gap-2')}>
                        <LazyTooltip
                            delay={0}
                            closeDelay={0}
                            render={<span />}
                            disabled={!shouldUseHoverInteractions}
                            disableHoverablePopup
                            placement={'top'}
                            offset={4}
                            content={'Zoom out'}
                        >
                            <Button
                                variant="ghost"
                                size="icon-sm"
                                disabled={pdfNavigationLocked}
                                aria-label={'Zoom out PDF'}
                                onClick={() =>
                                    pdfToolbarLogic.stepPdfZoom(
                                        -1,
                                        pdfNavigationLocked,
                                    )
                                }
                            >
                                <MinusIcon className="shrink-0" />
                            </Button>
                        </LazyTooltip>
                        <div
                            className={cn(
                                'inline-flex items-center gap-1 shrink-0',
                            )}
                        >
                            <div className={cn('w-14')}>
                                <Input
                                    aria-label="PDF zoom percentage"
                                    value={pdfZoomInput}
                                    size="sm"
                                    disabled={pdfNavigationLocked}
                                    onChange={(event) =>
                                        pdfToolbarLogic.setPdfZoomInput(
                                            event.target.value,
                                        )
                                    }
                                    onBlur={applyPdfZoomInput}
                                    className="w-full"
                                    onKeyDown={(event) =>
                                        pdfToolbarLogic.handlePdfZoomInputKeyDown(
                                            event,
                                            pdfNavigationLocked,
                                        )
                                    }
                                />
                            </div>
                            <span className={cn('mr-0.5')}>%</span>
                        </div>
                        <LazyTooltip
                            delay={0}
                            closeDelay={0}
                            render={<span />}
                            disabled={!shouldUseHoverInteractions}
                            disableHoverablePopup
                            placement={'top'}
                            offset={4}
                            content={'Zoom in'}
                        >
                            <Button
                                variant="ghost"
                                size="icon-sm"
                                disabled={pdfNavigationLocked}
                                aria-label={'Zoom in PDF'}
                                onClick={() =>
                                    pdfToolbarLogic.stepPdfZoom(
                                        1,
                                        pdfNavigationLocked,
                                    )
                                }
                            >
                                <PlusIcon className="shrink-0" />
                            </Button>
                        </LazyTooltip>
                    </div>
                    <Separator className={cn('my-1')} />
                    {pdfToolbarControls.zoomPresets.map((preset) => (
                        <Button
                            variant="ghost"
                            size="sm"
                            disabled={pdfNavigationLocked}
                            aria-label={`Set PDF zoom to ${preset.name}`}
                            key={`${preset.name}:${preset.value}`}
                            onClick={() =>
                                pdfToolbarLogic.applyPdfZoomPreset(
                                    preset.value,
                                    pdfNavigationLocked,
                                )
                            }
                            className={cn('w-full')}
                        >
                            {preset.name}
                        </Button>
                    ))}
                </div>
            </PopoverPopup>
        </Popover>
    )
}
