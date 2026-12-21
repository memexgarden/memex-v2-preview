import type { SelectorEntity } from '@app/common/features/page-interactions/types'
import type { PublicUserProfile } from '@app/common/features/users/cloud-functions/types'
import {
    DEFAULT_HIGHLIGHT_COLORS,
    type UserSettings,
} from '@app/common/features/users/types'
import { getAnonymousUserColor } from './anonymous-user-color'

type HighlightColorSettings = UserSettings['highlightColors'] | undefined

export function resolveHighlightColorValue(
    colorId: number,
    highlightColors: HighlightColorSettings,
): string {
    const colorSettings = (highlightColors?.config?.colors ??
        DEFAULT_HIGHLIGHT_COLORS) as Record<number, { value: string }>
    return colorSettings[colorId]?.value ?? colorSettings[1].value
}

/**
 * The colour a selector's highlight shows: its own colour, else the viewer's
 * first colour for their own highlights, else the colour of the user who made
 * it.
 */
export function resolveSelectorHighlightColorValue(params: {
    selector: SelectorEntity
    isLinkedToCurrentUser: () => boolean
    highlightColors: HighlightColorSettings
    publicUserProfilesById: Record<string, PublicUserProfile> | undefined
}): string {
    const { selector, highlightColors } = params
    const colorId = 'color' in selector ? selector.color : undefined
    if (colorId != null && colorId !== 1) {
        return resolveHighlightColorValue(colorId, highlightColors)
    }

    const userId = selector.user_id?.trim()
    if (!userId || params.isLinkedToCurrentUser()) {
        return resolveHighlightColorValue(1, highlightColors)
    }

    return (
        params.publicUserProfilesById?.[userId]?.color ??
        getAnonymousUserColor(userId)
    )
}
