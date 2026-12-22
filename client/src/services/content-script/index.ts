import type { ContentScriptServices, ContentScriptServicesDeps } from "./types";
import { TikTokContentScriptLogic } from "@/features/tiktok/content-script";
import { ArxivContentScriptLogic } from "@/features/arxiv/content-script";
import { XVideoSummaryContentScriptLogic } from "@/features/twitter-video-summary/content-script";
import { LinkedInContentScriptLogic } from "@/features/linkedin/content-script";
import { TwitterVideoSummaryAssetService } from "@/features/twitter-video-summary/services/assets";
import { setupBaseContentScriptServices } from "./base";
import {
  createSiteLogicLifecycle,
  getSiteLogics,
  type SiteLogicLifecycle,
} from "./site-logic-lifecycle";
import { NativeWebMcpToolRegistrationService } from "@/features/webmcp/services/native-tool-registration";
import type { WebMcpToolRegistrationServiceInterface } from "@/features/webmcp/services/types";

/**
 * UI services and third-party site logic for extension content scripts,
 * extension options and standalone in-page runtimes. The caller starts and
 * stops the site logic with `siteLogics`.
 */
export function setupContentScriptServices(
  deps: Omit<ContentScriptServicesDeps, "getServices">,
): ContentScriptServices & {
  webMcpToolRegistration: WebMcpToolRegistrationServiceInterface;
  siteLogics: SiteLogicLifecycle;
} {
  const services = setupBaseContentScriptServices(deps);
  const siteDeps: ContentScriptServicesDeps = {
    ...deps,
    getServices: () => services,
  };
  services.xVideoSummary = new XVideoSummaryContentScriptLogic({
    ...siteDeps,
    assetService: new TwitterVideoSummaryAssetService({
      fetch: globalThis.fetch.bind(globalThis),
    }),
    supportsCss: (condition) => CSS.supports(condition),
  });
  services.tiktok = new TikTokContentScriptLogic(siteDeps);
  services.arxiv = new ArxivContentScriptLogic(siteDeps);
  services.linkedin = new LinkedInContentScriptLogic({
    ...siteDeps,
    services: { logger: services.logger },
  });
  return Object.assign(services, {
    siteLogics: createSiteLogicLifecycle({
      getLogics: () => getSiteLogics(services),
    }),
    webMcpToolRegistration: new NativeWebMcpToolRegistrationService({
      document: deps.document,
      logger: services.logger,
    }),
  });
}
