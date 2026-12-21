const MEMEX_INSTALLED_MARKER_ID = 'memex-installed'
const EXTENSION_INJECTION_MARKER_IDS = new Set([
    MEMEX_INSTALLED_MARKER_ID,
    'memex-in-page-ui-host',
    'memex-in-page-ui-container',
])
export function ensureMemexInstalledMarker(): void {
    if (typeof document === 'undefined') {
        return
    }
    if (document.getElementById(MEMEX_INSTALLED_MARKER_ID) != null) {
        return
    }
    const marker = document.createElement('div')
    marker.id = MEMEX_INSTALLED_MARKER_ID
    marker.style.display = 'none'
    const mountTarget = document.body ?? document.documentElement
    mountTarget?.appendChild(marker)
}
function isExtensionInjectionMarkerNode(node: Node): boolean {
    return (
        node instanceof Element && EXTENSION_INJECTION_MARKER_IDS.has(node.id)
    )
}
export function mutationsIncludeExtensionInjectionMarker(
    mutations: MutationRecord[],
): boolean {
    return mutations.some((mutation) =>
        [...mutation.addedNodes, ...mutation.removedNodes].some(
            isExtensionInjectionMarkerNode,
        ),
    )
}
export function getExtensionInjectionObserverTargets(): Node[] {
    if (typeof document === 'undefined') {
        return []
    }
    const targets: Node[] = [document.documentElement]
    if (document.body != null && document.body !== document.documentElement) {
        targets.push(document.body)
    }
    return targets
}
