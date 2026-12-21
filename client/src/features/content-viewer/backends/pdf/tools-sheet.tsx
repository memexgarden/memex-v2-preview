import { DEFAULT_HIGHLIGHT_COLORS } from '@app/common/features/users/types'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { Badge } from '@/features/core/ui/coss/badge'
import { Button } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Separator } from '@/features/core/ui/coss/separator'
import {
    ToggleGroup,
    ToggleGroupItem,
} from '@/features/core/ui/coss/toggle-group'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import {
    ArrowUpRightIcon,
    CircleIcon,
    HandIcon,
    HighlighterIcon,
    MinusIcon,
    PenToolIcon,
    PencilIcon,
    PentagonIcon,
    Redo2Icon,
    SquareIcon,
    StrikethroughIcon,
    TypeIcon,
    UnderlineIcon,
    Undo2Icon,
    WavesIcon,
    WaypointsIcon,
} from '@/features/icons'
import { SourceIcon } from '@/features/icons/source-icon'
import type { IconSource } from '@/features/icons/types'
import type { PdfTextMarkupStyle, PdfToolbarControls } from '../../types'

export type PdfEditToolConfig = {
    id: string
    label: string
    icon: IconSource
    style?: PdfTextMarkupStyle
}

export type PdfToolsSheetColorOption = {
    id: string
    label: string
    value: string
}

export const PDF_NAVIGATE_TOOL: PdfEditToolConfig = {
    id: 'zoomNavigate',
    label: 'Zoom / Navigate',
    icon: HandIcon,
}

export const PDF_EDIT_TEXT_TOOLS: readonly PdfEditToolConfig[] = [
    {
        id: 'highlight',
        label: 'Highlight',
        icon: HighlighterIcon,
        style: 'highlight',
    },
    {
        id: 'underline',
        label: 'Underline',
        icon: UnderlineIcon,
        style: 'underline',
    },
    {
        id: 'strikeout',
        label: 'Strikethrough',
        icon: StrikethroughIcon,
        style: 'strikeout',
    },
    { id: 'squiggly', label: 'Squiggly', icon: WavesIcon, style: 'squiggly' },
    { id: 'freeText', label: 'Free Text', icon: TypeIcon },
]

export const PDF_EDIT_SHAPE_TOOLS: readonly PdfEditToolConfig[] = [
    { id: 'ink', label: 'Draw', icon: PencilIcon },
    { id: 'inkHighlighter', label: 'Ink Highlighter', icon: PenToolIcon },
    { id: 'square', label: 'Square', icon: SquareIcon },
    { id: 'circle', label: 'Circle', icon: CircleIcon },
    { id: 'line', label: 'Line', icon: MinusIcon },
    { id: 'lineArrow', label: 'Arrow', icon: ArrowUpRightIcon },
    { id: 'polyline', label: 'Polyline', icon: WaypointsIcon },
    { id: 'polygon', label: 'Polygon', icon: PentagonIcon },
]

const ALL_PDF_EDIT_TOOLS: readonly PdfEditToolConfig[] = [
    ...PDF_EDIT_TEXT_TOOLS,
    ...PDF_EDIT_SHAPE_TOOLS,
]

const DEFAULT_COLOR_OPTIONS: readonly PdfToolsSheetColorOption[] =
    Object.values(DEFAULT_HIGHLIGHT_COLORS)

export interface PdfToolsSheetProps {
    /** Active EmbedPDF toolbar controls (`pdfToolbarState.pdfToolbarControls`). */
    pdfToolbarControls: PdfToolbarControls | null
    /** Available highlight/annotation colors; defaults to `DEFAULT_HIGHLIGHT_COLORS`. */
    colors?: readonly PdfToolsSheetColorOption[]
    /** Currently selected color ID (`pdfToolbarState.pdfDrawingColorId`). */
    selectedColorId: number
    /** Shows the touch Zoom / Navigate tool and navigation-lock badge. Defaults to `true`. */
    isTouchDevice?: boolean
    /** Called when an edit tool is tapped (wire to `pdfToolbarLogic.selectPdfEditTool`). */
    onSelectTool: (tool: { id: string; style?: PdfTextMarkupStyle }) => void
    /** Called when Zoom / Navigate is tapped; defaults to `pdfToolbarControls?.setAnnotationTool(null)`. */
    onClearTool?: () => void
    /** Called when a color swatch is tapped (wire to `pdfToolbarLogic.applyPdfToolbarColorSelection`). */
    onSelectColor: (params: {
        colorId: number
        colorValue: string
    }) => void | Promise<void>
    /** Why the last color pick failed (`pdfToolbarState.pdfColorSelectionError`). */
    colorError?: string | null
    className?: string
}

/**
 * PDF annotation tools content for the phone bottom sheet: text markups,
 * drawing and shape tools, and highlight/annotation colors. Selecting a tool
 * or color updates EmbedPDF without closing the sheet.
 */
export function PdfToolsSheet({
    pdfToolbarControls,
    colors,
    selectedColorId,
    isTouchDevice = true,
    onSelectTool,
    onClearTool,
    onSelectColor,
    colorError,
    className,
}: PdfToolsSheetProps) {
    const colorOptions =
        colors && colors.length > 0 ? colors : DEFAULT_COLOR_OPTIONS
    const selectedColor =
        colorOptions.find((color) => Number(color.id) === selectedColorId) ??
        colorOptions[0]
    const allRuntimeTools = [
        ...(pdfToolbarControls?.annotationTools ?? []),
        ...(pdfToolbarControls?.shapeTools ?? []),
    ]
    const activeRuntimeTool = allRuntimeTools.find((tool) => tool.active)
    const activeEditTool =
        ALL_PDF_EDIT_TOOLS.find(
            (toolConfig) => toolConfig.id === activeRuntimeTool?.id,
        ) ?? null
    const selectedStyle = pdfToolbarControls?.selectedTextMarkupStyle ?? null
    const selectedStyleTool =
        activeEditTool ??
        ALL_PDF_EDIT_TOOLS.find(
            (toolConfig) =>
                toolConfig.style != null && toolConfig.style === selectedStyle,
        ) ??
        null
    const currentToolLabel =
        activeEditTool?.label ??
        (isTouchDevice ? PDF_NAVIGATE_TOOL.label : selectedStyleTool?.label) ??
        'None'
    const isNavigationLocked = isTouchDevice && activeEditTool != null

    // One tool is active at a time; Zoom / Navigate is the choice of no tool.
    // With a text markup selected, its style shows as the chosen markup tool.
    const pressedToolIds = [
        ...(isTouchDevice && activeEditTool == null
            ? [PDF_NAVIGATE_TOOL.id]
            : []),
        ...ALL_PDF_EDIT_TOOLS.filter(
            (toolConfig) =>
                activeRuntimeTool?.id === toolConfig.id ||
                (toolConfig.style != null &&
                    selectedStyle != null &&
                    selectedStyle === toolConfig.style),
        ).map((toolConfig) => toolConfig.id),
    ]

    const renderEditTool = (toolConfig: PdfEditToolConfig) => {
        const runtimeTool = allRuntimeTools.find(
            (candidate) => candidate.id === toolConfig.id,
        )

        return (
            <LazyTooltip
                key={toolConfig.id}
                content={toolConfig.label}
                placement="top"
                offset={4}
                disableHoverablePopup
                render={
                    <ToggleGroupItem
                        value={toolConfig.id}
                        pressed={pressedToolIds.includes(toolConfig.id)}
                        disabled={!runtimeTool || runtimeTool.disabled}
                        aria-label={`Use PDF ${toolConfig.label} tool`}
                        onClick={() => onSelectTool(toolConfig)}
                        className="w-full min-w-0"
                    />
                }
            >
                <SourceIcon icon={toolConfig.icon} />
            </LazyTooltip>
        )
    }

    return (
        <div
            data-testid="pdf-tools-sheet"
            className={cn('flex flex-col gap-4 min-w-0', className)}
        >
            <div className="flex items-center justify-between gap-2 min-h-8 min-w-0">
                <span className="truncate text-sm font-medium text-foreground">
                    {currentToolLabel}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                    {isNavigationLocked ? (
                        <Badge variant="warning" size="sm" className="shrink-0">
                            Zoom/Nav disabled
                        </Badge>
                    ) : null}
                    <Button
                        variant="ghost"
                        size="icon"
                        disabled={!pdfToolbarControls?.history.canUndo}
                        aria-label="Undo PDF annotation change"
                        onClick={() => pdfToolbarControls?.undo()}
                    >
                        <Undo2Icon className="shrink-0" />
                    </Button>
                    <Button
                        variant="ghost"
                        size="icon"
                        disabled={!pdfToolbarControls?.history.canRedo}
                        aria-label="Redo PDF annotation change"
                        onClick={() => pdfToolbarControls?.redo()}
                    >
                        <Redo2Icon className="shrink-0" />
                    </Button>
                </div>
            </div>

            <Separator />

            <div className="flex flex-col gap-2 min-w-0">
                <span className="text-xs font-medium text-muted-foreground">
                    Annotate
                </span>
                <ToggleGroup
                    value={pressedToolIds}
                    size="lg"
                    aria-label="PDF annotation tools"
                    className="grid grid-cols-4 w-full"
                >
                    {isTouchDevice ? (
                        <LazyTooltip
                            content={PDF_NAVIGATE_TOOL.label}
                            placement="top"
                            offset={4}
                            disableHoverablePopup
                            render={
                                <ToggleGroupItem
                                    value={PDF_NAVIGATE_TOOL.id}
                                    pressed={pressedToolIds.includes(
                                        PDF_NAVIGATE_TOOL.id,
                                    )}
                                    disabled={pdfToolbarControls == null}
                                    aria-label="Use PDF Zoom / Navigate tool"
                                    onClick={() =>
                                        onClearTool
                                            ? onClearTool()
                                            : pdfToolbarControls?.setAnnotationTool(
                                                  null,
                                              )
                                    }
                                    className="w-full min-w-0"
                                />
                            }
                        >
                            <SourceIcon icon={PDF_NAVIGATE_TOOL.icon} />
                        </LazyTooltip>
                    ) : null}
                    {PDF_EDIT_TEXT_TOOLS.map(renderEditTool)}
                </ToggleGroup>
            </div>

            <div className="flex flex-col gap-2 min-w-0">
                <span className="text-xs font-medium text-muted-foreground">
                    Draw &amp; Shapes
                </span>
                <ToggleGroup
                    value={pressedToolIds}
                    size="lg"
                    aria-label="PDF drawing and shape tools"
                    className="grid grid-cols-4 w-full"
                >
                    {PDF_EDIT_SHAPE_TOOLS.map(renderEditTool)}
                </ToggleGroup>
            </div>

            <Separator />

            <div className="flex flex-col gap-2 min-w-0">
                <span className="text-xs font-medium text-muted-foreground">
                    Colors
                </span>
                <ToggleGroup
                    value={selectedColor ? [selectedColor.id] : []}
                    size="lg"
                    aria-label="PDF annotation colors"
                    className="grid grid-cols-4 w-full"
                >
                    {colorOptions.map((color) => {
                        const colorId = Number(color.id)
                        return (
                            <LazyTooltip
                                key={color.id}
                                content={color.label}
                                placement="top"
                                offset={4}
                                disableHoverablePopup
                                render={
                                    <ToggleGroupItem
                                        value={color.id}
                                        pressed={
                                            colorId ===
                                            Number(selectedColor?.id)
                                        }
                                        aria-label={`Use ${color.label} for PDF annotations`}
                                        onClick={() => {
                                            void onSelectColor({
                                                colorId,
                                                colorValue: color.value,
                                            })
                                        }}
                                        className="w-full min-w-0"
                                    />
                                }
                            >
                                <span
                                    aria-hidden="true"
                                    className="size-5 rounded-sm border bg-(--pdf-tool-swatch-color) shrink-0"
                                    style={
                                        {
                                            '--pdf-tool-swatch-color':
                                                color.value,
                                        } as Record<string, string>
                                    }
                                />
                            </LazyTooltip>
                        )
                    })}
                </ToggleGroup>
                {colorError ? (
                    <Alert variant="error">
                        <AlertDescription>{colorError}</AlertDescription>
                    </Alert>
                ) : null}
            </div>
        </div>
    )
}
