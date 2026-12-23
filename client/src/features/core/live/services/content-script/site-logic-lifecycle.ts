import type { LogicPluginLifecycle } from "@app/common/features/core/logic/logic";
import {
  startSiteLogicRun,
  type SiteLogicLifecycleDeps,
} from "../../content-script/site-logic-run";
import type { SiteContentScriptServices } from "./types";

/**
 * Starts and stops the third-party site logic of one runtime. The owner of the
 * runtime calls `initialize` after the setup and `cleanup` when it unmounts.
 * A later `initialize` starts the site logic again.
 */
export interface SiteLogicLifecycle {
  initialize(): Promise<void>;
  cleanup(): Promise<void>;
}

export function getSiteLogics(
  services: SiteContentScriptServices,
): LogicPluginLifecycle[] {
  return [
    services.twitter,
    services.reddit,
    services.instagram,
    services.xVideoSummary,
    services.arxiv,
    services.tiktok,
    services.linkedin,
    services.facebook,
    services.youtubeShorts,
  ].filter((logic) => logic !== undefined);
}

export function createSiteLogicLifecycle(
  deps: SiteLogicLifecycleDeps,
): SiteLogicLifecycle {
  let current: ReturnType<typeof startSiteLogicRun> | undefined;
  let stopped = Promise.resolve();
  return {
    initialize() {
      current ??= startSiteLogicRun(deps, stopped);
      return current.initialized;
    },
    cleanup() {
      if (current) {
        stopped = current.cleanup();
        current = undefined;
      }
      return stopped;
    },
  };
}
