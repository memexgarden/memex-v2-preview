import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";

export async function startTutorialSession({
  bgModules,
  logger,
}: {
  bgModules: Pick<BackgroundModuleRemoteInterfaces, "auth" | "tutorial">;
  logger: LoggerServiceInterface;
}): Promise<void> {
  try {
    await bgModules.tutorial.setupTutorialSession();

    try {
      const session = await bgModules.auth.refreshIdToken();
      await bgModules.auth.initializeUserFn({
        accessToken: session.accessToken,
      });
    } catch (error) {
      logger.error("Failed to initialize tutorial user storage entries", {
        error,
      });
    }

    try {
      await bgModules.auth.confirmAuth();
    } catch (error) {
      logger.error("Failed to confirm tutorial auth", { error });
    }
  } catch (error) {
    logger.error("Failed to bootstrap tutorial session", { error });
  }
}
