export interface PointerTrackingServiceInterface {
    start(): void
    /** Reads the active trigger center as a share of the viewport height without starting tracking. */
    getLastPointerDownViewportY(): number | null
}
