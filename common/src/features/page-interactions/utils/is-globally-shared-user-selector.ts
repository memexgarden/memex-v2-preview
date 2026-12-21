import type { ContentEntity } from '../types'

function normalizePotentialSharedSelectorType(
    selectorType: unknown,
): string | null {
    switch (selectorType) {
        case 'text-selector':
            return 'text_selector'
        case 'youtube-range-selector':
            return 'media_range'
        case 'text_selector':
        case 'media_range':
            return selectorType
        default:
            return null
    }
}

export function isGloballySharedUserSelector(params: {
    type: ContentEntity['type']
    metadata?: Record<string, unknown>
}): boolean {
    if (params.type !== 'selector') return false
    const selectorType = normalizePotentialSharedSelectorType(
        params.metadata?.selector_type,
    )
    return selectorType === 'text_selector' || selectorType === 'media_range'
}
