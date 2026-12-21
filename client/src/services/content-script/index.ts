import type { ContentScriptServices, ContentScriptServicesDeps } from './types'
import { TikTokContentScriptLogic } from '@/features/tiktok/content-script'
import { ArxivContentScriptLogic } from '@/features/arxiv/content-script'
import { XVideoSummaryContentScriptLogic } from '@/features/twitter-video-summary/content-script'
import { LinkedInContentScriptLogic } from '@/features/linkedin/content-script'
import { TwitterVideoSummaryAssetService } from '@/features/twitter-video-summary/services/assets'
import { setupBaseContentScriptServices } from './base'
import {
    NativeWebMcpToolRegistrationService,
    type WebMcpToolRegistrationServiceInterface,
} from '@/features/webmcp/services/native-tool-registration'

/**
 * UI services and third-party site logic for extension content scripts,
 * extension options and standalone in-page runtimes.
 */
export function setupContentScriptServices(
    deps: Omit<ContentScriptServicesDeps, 'getServices'>,
): ContentScriptServices & {
    webMcpToolRegistration: WebMcpToolRegistrationServiceInterface
} {
    const services = setupBaseContentScriptServices(deps)
    const siteDeps: ContentScriptServicesDeps = {
        ...deps,
        getServices: () => services,
    }
    services.xVideoSummary = new XVideoSummaryContentScriptLogic(
        siteDeps,
        new TwitterVideoSummaryAssetService({
            fetch: globalThis.fetch.bind(globalThis),
        }),
    )
    services.tiktok = new TikTokContentScriptLogic(siteDeps)
    services.arxiv = new ArxivContentScriptLogic(siteDeps)
    services.linkedin = new LinkedInContentScriptLogic({
        ...siteDeps,
        services: { logger: services.logger },
    })
    return Object.assign(services, {
        webMcpToolRegistration: new NativeWebMcpToolRegistrationService(
            deps.document,
            services.logger,
        ),
    })
}
