export type NativeMobileDeviceType = 'phone' | 'tablet' | 'desktop'

const TABLET_MIN_SHORT_EDGE = 768
const TABLET_MAX_SHORT_EDGE = 1024

export function isTabletSizedViewport(params: {
    viewportWidth: number
    viewportHeight: number
}): boolean {
    const shortestEdge = Math.min(params.viewportWidth, params.viewportHeight)

    return (
        shortestEdge >= TABLET_MIN_SHORT_EDGE &&
        shortestEdge <= TABLET_MAX_SHORT_EDGE
    )
}
