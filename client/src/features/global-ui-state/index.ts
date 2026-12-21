export const OVERLAY_STACK_BASE_Z_INDEX = 2147483000

export function getOverlayStackZIndex(
    registeredIndex: number,
    overlayCount: number,
): number {
    return (
        OVERLAY_STACK_BASE_Z_INDEX +
        (registeredIndex >= 0 ? registeredIndex : overlayCount)
    )
}
