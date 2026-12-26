import type { LogicPluginLifecycle } from "@app/common/features/core/logic/logic";
import type { ContentScriptServices, ContentScriptServicesDeps } from "./types";
import { isArxivHost } from "@/features/arxiv/utils/content-script-host";
import { isLinkedInHost } from "@/features/linkedin/utils/content-script-host";
import { isTikTokHost } from "@/features/tiktok/utils/content-script-host";
import { isXVideoSummaryHost } from "@/features/twitter-video-summary/utils/content-script-host";
import { setupBaseContentScriptServices } from "./base";
import {
  createSiteLogicLifecycle,
  getSiteLogics,
  type SiteLogicLifecycle,
} from "./site-logic-lifecycle";

/**
 * Like `setupContentScriptServices`, but loads the site logic that only acts
 * on its own site (X video summary, TikTok, arXiv, LinkedIn) on that site
 * only, when the caller starts `siteLogics`. For runtimes that load their code
 * in chunks, so other pages do not load that logic. The page tools can mount
 * before or after that load, so `onSiteLogicLoaded` tells when it is there.
 */
export function setupContentScriptServicesWithLazySiteLogic(
  deps: Omit<ContentScriptServicesDeps, "getServices">,
  onSiteLogicLoaded?: () => void,
): ContentScriptServices & { siteLogics: SiteLogicLifecycle } {
  const services = setupBaseContentScriptServices(deps);
  const siteDeps: ContentScriptServicesDeps = {
    ...deps,
    getServices: () => services,
  };
  const location = deps.window.location;
  const loadSiteLogic = async (): Promise<LogicPluginLifecycle | undefined> => {
    if (isXVideoSummaryHost(location)) {
      const [
        { XVideoSummaryContentScriptLogic },
        { TwitterVideoSummaryAssetService },
      ] = await Promise.all([
        import("@/features/twitter-video-summary/ui/x-video-summary-content-script-logic"),
        import("@/features/twitter-video-summary/services/twitter-video-summary-asset-service"),
      ]);
      services.xVideoSummary ??= new XVideoSummaryContentScriptLogic({
        ...siteDeps,
        services: { webExtension: services.webExtension },
        assetService: new TwitterVideoSummaryAssetService({
          fetch: globalThis.fetch.bind(globalThis),
        }),
        supportsCss: (condition) => CSS.supports(condition),
      });
      return services.xVideoSummary;
    } else if (isTikTokHost(location)) {
      const { TikTokContentScriptLogic } =
        await import("@/features/tiktok/ui/tiktok-content-script-logic");
      services.tiktok ??= new TikTokContentScriptLogic(siteDeps);
      return services.tiktok;
    } else if (isArxivHost(location)) {
      const { ArxivContentScriptLogic } =
        await import("@/features/arxiv/ui/arxiv-content-script-logic");
      services.arxiv ??= new ArxivContentScriptLogic(siteDeps);
      return services.arxiv;
    } else if (isLinkedInHost(location)) {
      const { LinkedInContentScriptLogic } =
        await import("@/features/linkedin/ui/linkedin-content-script-logic");
      services.linkedin ??= new LinkedInContentScriptLogic({
        ...siteDeps,
        services: { logger: services.logger },
      });
      return services.linkedin;
    }
    return undefined;
  };
  return Object.assign(services, {
    siteLogics: createSiteLogicLifecycle({
      getLogics: () => getSiteLogics(services),
      lateLogic: {
        load: async () => {
          const logic = await loadSiteLogic();
          onSiteLogicLoaded?.();
          return logic;
        },
        onError: (error) => {
          deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "content-script-services:load-site-logic",
              errorClass: "yellow",
            },
          });
        },
      },
    }),
  });
}
