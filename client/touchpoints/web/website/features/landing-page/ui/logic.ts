export const HERO_GRADIENT_DISAPPEAR_HEIGHT = 100
export const SAVE_STATE_ICON_REPLACEMENT_FADE_DURATION_MS = 2200

export type LandingPageVirtualSectionState = {
    beatCount: number
    activeBeat: number
    progress: number
    beatProgress: number
}

export const getLandingHeroHeaderVisible = ({
    activeSection,
    scrollTop,
    viewportHeight,
}: {
    activeSection: string
    scrollTop: number
    viewportHeight: number
}) => activeSection === 'hero' && scrollTop < Math.max(1, viewportHeight) * 0.3

export const getActiveSectionIndexForViewport = ({
    layouts,
    scrollTop,
    viewportHeight,
    sectionIds,
}: {
    layouts: Record<string, { top: number; height: number }>
    scrollTop: number
    viewportHeight: number
    sectionIds: ReadonlyArray<string>
}): number => {
    if (sectionIds.length === 0) return 0
    const activationLine = scrollTop + Math.max(1, viewportHeight) * 0.9
    const matchedIndex = sectionIds.findIndex((sectionId) => {
        const layout = layouts[sectionId]
        return (
            layout != null &&
            activationLine >= layout.top &&
            activationLine < layout.top + Math.max(1, layout.height)
        )
    })
    if (matchedIndex >= 0) return matchedIndex
    const centerLine = scrollTop + Math.max(1, viewportHeight) / 2
    return sectionIds.reduce((bestIndex, sectionId, index) => {
        const best = layouts[sectionIds[bestIndex]]
        const next = layouts[sectionId]
        if (best == null || next == null)
            return best == null ? index : bestIndex
        return Math.abs(centerLine - (next.top + next.height / 2)) <
            Math.abs(centerLine - (best.top + best.height / 2))
            ? index
            : bestIndex
    }, 0)
}
