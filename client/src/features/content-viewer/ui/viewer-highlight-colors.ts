import type { UserSettings } from '@app/common/features/users/types'
import {
    DEFAULT_HIGHLIGHT_COLORS,
    SETTINGS_CONFIG,
} from '@app/common/features/users/types'
import type { PdfToolsSheetColorOption as HighlightColorOption } from '../backends/pdf'

export function getHighlightColorOptions(
    highlightColors: UserSettings['highlightColors'] | undefined,
): HighlightColorOption[] {
    const colors = highlightColors?.config.colors ?? DEFAULT_HIGHLIGHT_COLORS
    return Array.isArray(colors)
        ? colors
        : Object.values(colors as Record<number, HighlightColorOption>)
}

export function getPdfDrawingDefaultColorId(
    highlightColors: UserSettings['highlightColors'] | undefined,
): number {
    return (
        highlightColors?.localConfig.defaultColor ??
        SETTINGS_CONFIG.highlightColors.localConfig.defaultColor
    )
}
