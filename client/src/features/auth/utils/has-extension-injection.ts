const EXTENSION_INJECTION_MARKER_IDS = [
    'memex-installed',
    'memex-in-page-ui-host',
    'memex-in-page-ui-container',
]

export function hasMemexExtensionInjection(): boolean {
    if (typeof document === 'undefined') {
        return false
    }

    return EXTENSION_INJECTION_MARKER_IDS.some(
        (id) => document.getElementById(id) != null,
    )
}
