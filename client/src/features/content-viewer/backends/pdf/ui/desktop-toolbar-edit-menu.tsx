import { useOverlay } from '@/features/core/ui/components/overlay'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { Badge } from '@/features/core/ui/coss/badge'
import { Button } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Popover, PopoverPopup } from '@/features/core/ui/coss/popover'
import { SourceIcon } from '@/features/icons/source-icon'
import type { PdfToolbarControls } from '../../../types'
import type { PdfToolbarLogic } from '../../../ui/pdf-toolbar-logic'
import {
    PDF_EDIT_SHAPE_TOOLS,
    PDF_EDIT_TEXT_TOOLS,
    PDF_NAVIGATE_TOOL,
    type PdfEditToolConfig,
    type PdfToolsSheetColorOption,
} from '../tools-sheet'

// Desktop never offered Draw (`ink`); the phone Tools sheet does.
const DESKTOP_PDF_EDIT_SHAPE_TOOLS = PDF_EDIT_SHAPE_TOOLS.filter(
    (toolConfig) => toolConfig.id !== 'ink',
)

type PdfDesktopEditMenuProps = {
    isOpen: boolean
    anchorElement: HTMLElement | null
    menuZIndex: number
    shouldUseHoverInteractions: boolean
    pdfToolbarLogic: PdfToolbarLogic
    pdfToolbarControls: PdfToolbarControls
    pdfNavigationLocked: boolean
    isTouchDevice: boolean
    activePdfEditTool: PdfEditToolConfig | null
    pdfCurrentToolLabel: string
    highlightColorOptions: PdfToolsSheetColorOption[]
    selectedPdfDrawingColor?: PdfToolsSheetColorOption
}

export function PdfDesktopEditMenu({
    isOpen,
    anchorElement,
    menuZIndex,
    shouldUseHoverInteractions,
    pdfToolbarLogic,
    pdfToolbarControls,
    pdfNavigationLocked,
    isTouchDevice,
    activePdfEditTool,
    pdfCurrentToolLabel,
    highlightColorOptions,
    selectedPdfDrawingColor,
}: PdfDesktopEditMenuProps) {
    const editMenu = useOverlay({
        kind: 'popover',
        isOpen,
        targetRef: anchorElement,
        onClose: () => pdfToolbarLogic.setIsPdfDrawingColorMenuOpen(false),
        zIndex: menuZIndex,
    })

    if (!isOpen) return null

    const renderPdfEditToolButton = (toolConfig: PdfEditToolConfig) => {
        const tool = [
            ...(pdfToolbarControls.annotationTools ?? []),
            ...(pdfToolbarControls.shapeTools ?? []),
        ].find((candidate) => candidate.id === toolConfig.id)
        const selectedStyle = pdfToolbarControls.selectedTextMarkupStyle
        const shouldPatchSelectedTextMarkup =
            toolConfig.style != null && selectedStyle != null
        const isActive = shouldPatchSelectedTextMarkup
            ? selectedStyle === toolConfig.style
            : tool?.active
        const isCurrentTool = tool?.active === true

        return (
            <LazyTooltip
                key={toolConfig.id}
                render={<span />}
                disabled={!shouldUseHoverInteractions}
                disableHoverablePopup
                delay={0}
                placement={'top'}
                offset={4}
                content={toolConfig.label}
            >
                <Button
                    variant="ghost"
                    size="icon-sm"
                    disabled={!tool || tool.disabled}
                    aria-pressed={isCurrentTool || isActive}
                    aria-label={`Use PDF ${toolConfig.label} tool`}
                    onClick={() =>
                        pdfToolbarLogic.selectPdfEditTool(
                            toolConfig,
                            isTouchDevice,
                        )
                    }
                    className={cn('w-full min-w-0')}
                >
                    <SourceIcon icon={toolConfig.icon} />
                </Button>
            </LazyTooltip>
        )
    }

    return (
        <Popover {...editMenu.rootProps} modal={false}>
            <PopoverPopup
                anchor={anchorElement}
                {...editMenu.positionProps}
                side="bottom"
                align="end"
                portalProps={editMenu.portalProps}
                {...editMenu.popupProps}
                {...editMenu.focusProps}
                className="w-max"
            >
                <div
                    role="presentation"
                    className="flex flex-col min-w-36 p-2 w-72 gap-2.5 max-w-full"
                    onClick={(event) => event.stopPropagation()}
                    onMouseDown={(event) => event.stopPropagation()}
                >
                    <div
                        className={cn(
                            'flex items-center justify-between gap-2 min-h-8 min-w-0',
                        )}
                    >
                        <span className={cn('truncate')}>
                            {pdfCurrentToolLabel}
                        </span>
                        {isTouchDevice && pdfNavigationLocked ? (
                            <Badge
                                variant="warning"
                                size="sm"
                                className={cn('flex-none')}
                            >
                                Zoom/Nav disabled
                            </Badge>
                        ) : null}
                    </div>
                    <div className={cn('flex flex-col gap-1.5')}>
                        <div className={cn('grid grid-cols-4 gap-1.5')}>
                            {isTouchDevice ? (
                                <LazyTooltip
                                    delay={0}
                                    closeDelay={0}
                                    render={
                                        <Button
                                            variant="ghost"
                                            size="icon-sm"
                                            aria-pressed={
                                                activePdfEditTool == null
                                            }
                                            aria-label={
                                                'Use PDF Zoom / Navigate tool'
                                            }
                                            onClick={() => {
                                                pdfToolbarControls.setAnnotationTool(
                                                    null,
                                                )
                                            }}
                                            className={cn('w-full min-w-0')}
                                        >
                                            <SourceIcon
                                                icon={PDF_NAVIGATE_TOOL.icon}
                                            />
                                        </Button>
                                    }
                                    disabled={!shouldUseHoverInteractions}
                                    disableHoverablePopup
                                    placement={'top'}
                                    offset={4}
                                    content={PDF_NAVIGATE_TOOL.label}
                                />
                            ) : null}
                            {PDF_EDIT_TEXT_TOOLS.map(renderPdfEditToolButton)}
                        </div>
                    </div>
                    <div className={cn('flex flex-col gap-1.5')}>
                        <span className={cn('py-1 px-2 ')}>Shapes</span>
                        <div className={cn('grid grid-cols-4 gap-1.5')}>
                            {DESKTOP_PDF_EDIT_SHAPE_TOOLS.map(
                                renderPdfEditToolButton,
                            )}
                        </div>
                    </div>
                    <div className={cn('flex flex-col gap-1.5')}>
                        <span className={cn('py-1 px-2 ')}>Colors</span>
                        <div className={cn('grid grid-cols-6 gap-1.5')}>
                            {highlightColorOptions.map((color) => {
                                const colorId = Number(color.id)
                                return (
                                    <LazyTooltip
                                        delay={0}
                                        closeDelay={0}
                                        render={
                                            <Button
                                                variant="secondary"
                                                size="sm"
                                                aria-pressed={
                                                    colorId ===
                                                    Number(
                                                        selectedPdfDrawingColor?.id,
                                                    )
                                                }
                                                aria-label={`Use ${color.label} for PDF annotations`}
                                                key={color.id}
                                                onClick={() => {
                                                    void pdfToolbarLogic.applyPdfToolbarColorSelection(
                                                        {
                                                            colorId,
                                                            colorValue:
                                                                color.value,
                                                        },
                                                    )
                                                }}
                                                className={cn('w-full min-w-0')}
                                            >
                                                <div
                                                    className={cn(
                                                        'size-5 border  shrink-0',
                                                    )}
                                                    style={{
                                                        background: color.value,
                                                    }}
                                                />
                                            </Button>
                                        }
                                        disabled={!shouldUseHoverInteractions}
                                        disableHoverablePopup
                                        key={color.id}
                                        placement={'top'}
                                        offset={4}
                                        content={color.label}
                                    />
                                )
                            })}
                        </div>
                    </div>
                </div>
            </PopoverPopup>
        </Popover>
    )
}
