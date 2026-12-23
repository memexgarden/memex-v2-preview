import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { isOnboardingTwitterUrl } from "@app/common/features/core/utils/onboarding/onboarding-tutorial-urls";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { ContentScriptGlobalUILogic } from "@/features/global-ui-state/ui/content-script-global-ui-logic";
import { InstagramInteractionLogic } from "@/features/instagram/ui/instagram-interaction-logic";
import { TwitterInteractionLogic } from "@/features/twitter/ui/logic";
import type { ContentScriptServices } from "@/features/core/live/services/content-script/types";
import { isMemexTutorialPage } from "@/features/core/utils/memex-url-utils";

interface SocialInteractionsSetup {
  bgModules: BackgroundModuleRemoteInterfaces;
  globalLogic: Pick<ContentScriptGlobalUILogic, "events" | "plugins">;
  services: Pick<ContentScriptServices, "instagram" | "twitter">;
  logger: LoggerServiceInterface;
  isDisposed: () => boolean;
  addCleanup: (cleanup: () => void | Promise<void>) => void;
}

/** Runs in the top frame only. */
export async function setupTwitterInteractions({
  bgModules,
  globalLogic,
  services,
  logger,
  isDisposed,
  addCleanup,
}: SocialInteractionsSetup): Promise<void> {
  const isTwitterPage = /(^|\.)(x\.com|twitter\.com)$/i.test(
    window.location.hostname,
  );
  const twitterInteractionLogic =
    isTwitterPage || isMemexTutorialPage(window.location.href)
      ? new TwitterInteractionLogic({ bgModules, isOnboardingTwitterUrl })
      : null;
  if (twitterInteractionLogic) {
    addCleanup(() => twitterInteractionLogic.cleanup());
    const settings = globalLogic.plugins.settings;
    const xSyncStatusLoad = isTwitterPage
      ? settings.loadXSyncStatus()
      : undefined;
    twitterInteractionLogic.attachEvents(globalLogic.events);
    await twitterInteractionLogic.initialize();
    if (isDisposed()) return;
    const unsubscribeTwitterInteractions = services.twitter.events.listen(
      async ({ interaction }) => {
        try {
          await xSyncStatusLoad;
          if (isDisposed()) return;
          await twitterInteractionLogic.saveTweetViaInteraction({
            ...interaction,
            xSyncStatus: settings.state.xSyncStatus,
          });
        } catch (error) {
          logger.error("Memex: Failed to save tweet", { error });
        }
      },
    );
    addCleanup(unsubscribeTwitterInteractions);
  }
}

export async function setupInstagramInteractions({
  bgModules,
  globalLogic,
  services,
  logger,
  isDisposed,
  addCleanup,
}: SocialInteractionsSetup): Promise<void> {
  const instagramInteractionLogic = new InstagramInteractionLogic({
    bgModules,
  });
  addCleanup(() => instagramInteractionLogic.cleanup());
  instagramInteractionLogic.attachEvents(globalLogic.events);
  await instagramInteractionLogic.initialize();
  if (isDisposed()) return;
  const unsubscribeInstagramInteractions = services.instagram.events.listen(
    async ({ interaction }) => {
      try {
        await instagramInteractionLogic.saveInstagramViaInteraction(
          interaction,
        );
      } catch (error) {
        logger.error("Memex: Failed to save Instagram content", {
          error,
        });
      }
    },
  );
  addCleanup(unsubscribeInstagramInteractions);
}
