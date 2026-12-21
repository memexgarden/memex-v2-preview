import type { TaskState } from '@app/common/features/core/logic/logic'

export interface FloatingTooltipStyle {
    position?: 'fixed' | 'absolute' | 'relative' | 'static' | 'sticky'
    left?: number | string
    top?: number | string
    bottom?: number | string
    transform?: string
    maxWidth?: number | string
}

export interface HighlightHistoryItem {
    noteId: string
    selectorId: string
    timestamp: number
}

export interface HighlightingTooltipLogicState {
    reply: string
    message: string
    messageSendState: TaskState
    enableTooltipState: TaskState
    enableTooltipError: string | null
    blockTooltipState: TaskState
    blockTooltipError: string | null
    deleteHighlightState: TaskState
    deleteHighlightError: string | null
    deletePendingHighlightsState: TaskState
    deletePendingHighlightsError: string | null
    flushPendingHighlightsState: TaskState
    flushPendingHighlightsError: string | null
    isOpen: boolean
    selectionRange: Range | null
    isDisabledForSession: boolean
    isColorPickerOpen: boolean
    isUndoTooltipVisible: boolean
    pendingDeletes: HighlightHistoryItem[]
    undoCountdown: number
    clickedSelectorId: string | null
    canDeleteClickedSelector: boolean
    pendingPdfImageSelectionId: string | null
    pendingPdfImageSelectionColor: number | null
    isAutoHighlightActive: boolean
    isMoreMenuOpen: boolean
    moreButtonElement: HTMLButtonElement | null
    showOnlyMyNotes: boolean
    tooltipFloatingStyles: FloatingTooltipStyle
    pdfTooltipStyles: FloatingTooltipStyle | null
    undoTooltipFloatingStyles: FloatingTooltipStyle
    tooltipPageUrl: string
}
