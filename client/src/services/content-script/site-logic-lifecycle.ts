import {
  InitializationCancelledError,
  type LogicPluginLifecycle,
} from "@app/common/features/core/logic/logic";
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

interface SiteLogicLifecycleDeps {
  /** The site logic that is there now, also after a late load. */
  getLogics(): LogicPluginLifecycle[];
  /**
   * Site logic that loads after the other logic started. `initialize` does not
   * wait for it, so a failure goes to `onError`.
   */
  lateLogic?: {
    load(): Promise<LogicPluginLifecycle | undefined>;
    onError(error: unknown): void;
  };
}

export function getSiteLogics(
  services: SiteContentScriptServices,
): LogicPluginLifecycle[] {
  return [
    services.reddit,
    services.instagram,
    services.tiktok,
    services.linkedin,
    {
      initialize: async () => {},
      cleanup: async () => {
        services.facebook.dispose();
        services.youtubeShorts.dispose();
      },
    },
  ].filter((logic) => logic !== undefined);
}

export function createSiteLogicLifecycle(
  deps: SiteLogicLifecycleDeps,
): SiteLogicLifecycle {
  let currentRun = 0;

  const start = async (logics: LogicPluginLifecycle[]): Promise<void> => {
    try {
      await Promise.all(logics.map((logic) => logic.initialize()));
    } catch (error) {
      // The owner stopped the site logic during the start.
      if (!(error instanceof InitializationCancelledError)) {
        throw error;
      }
    }
  };

  const startLateLogic = async (
    run: number,
    load: () => Promise<LogicPluginLifecycle | undefined>,
  ): Promise<void> => {
    const logic = await load();
    if (logic && run === currentRun) {
      await start([logic]);
    }
  };

  return {
    async initialize() {
      currentRun += 1;
      const run = currentRun;
      const { lateLogic } = deps;
      if (lateLogic) {
        void startLateLogic(run, lateLogic.load).catch(lateLogic.onError);
      }
      await start(deps.getLogics());
    },
    async cleanup() {
      currentRun += 1;
      const results = await Promise.allSettled(
        deps.getLogics().map((logic) => logic.cleanup()),
      );
      const errors = results.flatMap((result) =>
        result.status === "rejected" ? [result.reason as unknown] : [],
      );
      if (errors.length === 1) {
        throw errors[0];
      }
      if (errors.length > 1) {
        throw new AggregateError(errors, "Failed to stop the site logic");
      }
    },
  };
}
