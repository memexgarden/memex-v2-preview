import type { ContentScriptServices, UIServices } from './types'

/**
 * Checks for the site logic that the extension and standalone
 * in-page runtimes build. The web app builds the UI services alone.
 */
export function hasSiteContentScriptServices(
    services: UIServices,
): services is ContentScriptServices {
    return 'reddit' in services && 'twitter' in services
}
