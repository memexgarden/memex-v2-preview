export const FEATUREBASE_TOP_OVERLAY_Z_INDEX = 2147483648

const FEATUREBASE_OVERLAY_SELECTORS = [
    '#fb-portal-root',
    '#featurebase-messenger-container',
    '#featurebase-iframe-wrapper',
    '#featurebase-notification-wrapper',
    '#featurebase-messenger-launcher-frame-wrapper',
    '#featurebase-widget-overlay',
    '#featurebase-popup-iframe',
    '#featurebase-popup-overlay',
    '[data-featurebase-widget]',
    '.featurebase-iframe-wrapper',
    '.featurebase-messenger-frame-wrapper',
    '.featurebase-messenger-launcher-frame-wrapper',
    '.featurebase-notification-frame-wrapper',
    '.featurebase-widget-overlay',
    '.featurebase-popup-overlay',
].join(',')

export function raiseFeaturebaseOverlayLayer(): void {
    if (typeof document === 'undefined') {
        return
    }

    document
        .querySelectorAll<HTMLElement>(FEATUREBASE_OVERLAY_SELECTORS)
        .forEach((element) => {
            element.style.zIndex = String(FEATUREBASE_TOP_OVERLAY_Z_INDEX)
        })
}

export function scheduleFeaturebaseOverlayLayerRefresh(): void {
    if (typeof window === 'undefined') {
        return
    }

    raiseFeaturebaseOverlayLayer()

    if (typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(raiseFeaturebaseOverlayLayer)
    } else {
        window.setTimeout(raiseFeaturebaseOverlayLayer, 0)
    }

    window.setTimeout(raiseFeaturebaseOverlayLayer, 250)
    window.setTimeout(raiseFeaturebaseOverlayLayer, 1000)
}
