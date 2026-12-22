import type { LogicPluginLifecycle } from "@app/common/features/core/logic/logic";
import type { ContentScriptServices, ContentScriptServicesDeps } from "./types";
import { isArxivHost } from "@/features/arxiv/content-script/host";
import { isLinkedInHost } from "@/features/linkedin/content-script/host";
import { isTikTokHost } from "@/features/tiktok/content-script/host";
import { isXVideoSummaryHost } from "@/features/twitter-video-summary/content-script/host";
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
 * in chunks, so other pages do not load that logic.
 */
export function setupContentScriptServicesWithLazySiteLogic(
  deps: Omit<ContentScriptServicesDeps, "getServices">,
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
        import("@/features/twitter-video-summary/content-script"),
        import("@/features/twitter-video-summary/services/assets"),
      ]);
      services.xVideoSummary ??= new XVideoSummaryContentScriptLogic({
        ...siteDeps,
        assetService: new TwitterVideoSummaryAssetService({
          fetch: globalThis.fetch.bind(globalThis),
        }),
        supportsCss: (condition) => CSS.supports(condition),
      });
      return services.xVideoSummary;
    } else if (isTikTokHost(location)) {
      const { TikTokContentScriptLogic } =
        await import("@/features/tiktok/content-script");
      services.tiktok ??= new TikTokContentScriptLogic(siteDeps);
      return services.tiktok;
    } else if (isArxivHost(location)) {
      const { ArxivContentScriptLogic } =
        await import("@/features/arxiv/content-script");
      services.arxiv ??= new ArxivContentScriptLogic(siteDeps);
      return services.arxiv;
    } else if (isLinkedInHost(location)) {
      const { LinkedInContentScriptLogic } =
        await import("@/features/linkedin/content-script");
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
        load: loadSiteLogic,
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
