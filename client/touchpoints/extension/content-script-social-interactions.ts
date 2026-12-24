import { Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { isOnboardingTwitterUrl } from "@app/common/features/core/utils/onboarding/onboarding-tutorial-urls";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
import { trackAccount } from "@/features/core/utils/track-account";
import { loadXSyncStatus } from "@/features/settings/utils/settings-plugin-load-operations";
import type { ContentScriptGlobalUILogic } from "@/features/global-ui-state/ui/content-script-global-ui-logic";
import { InstagramInteractionLogic } from "@/features/instagram/ui/instagram-interaction-logic";
import { TwitterInteractionLogic } from "@/features/twitter/ui/logic";
import type { ContentScriptServices } from "@/features/core/live/services/content-script/types";
import type { XSyncSettingsStatus } from "@/features/settings/types";
import { isMemexTutorialPage } from "@/features/core/utils/memex-url-utils";

interface SocialInteractionsSetup {
  bgModules: BackgroundModuleRemoteInterfaces;
  globalLogic: Pick<ContentScriptGlobalUILogic, "events" | "plugins" | "state">;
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
      ({ interaction }) => {
        const isSameAccount = trackAccount(() => globalLogic.state);
        // The person saved the post on X, so this ends also after a close.
        return runCacheRead(
          Effect.gen(function* () {
            yield* cacheRead(async () => xSyncStatusLoad);
            const xSyncStatus =
              isTwitterPage && !settings.state.xSyncStatus
                ? yield* readXSyncStatus({ bgModules, globalLogic })
                : settings.state.xSyncStatus;
            yield* cacheRead(async () => {
              if (!isSameAccount()) {
                bgModules.errorHandling.events.emitDetached({
                  type: "captureError",
                  error: new Error("The account changed before the save"),
                  options: {
                    context: "save-tweet-via-interaction",
                    errorClass: "red",
                  },
                });
                return;
              }
              await twitterInteractionLogic.saveTweetViaInteraction({
                ...interaction,
                xSyncStatus,
              });
            });
          }).pipe(
            Effect.catch((error) =>
              Effect.sync(() =>
                logger.error("Memex: Failed to save tweet", { error }),
              ),
            ),
          ),
        );
      },
    );
    addCleanup(unsubscribeTwitterInteractions);
  }
}

/** Reads the status for one save: the read of the page UI ends with it. */
function readXSyncStatus({
  bgModules,
  globalLogic,
}: Pick<SocialInteractionsSetup, "bgModules" | "globalLogic">) {
  return cacheRead(async () => {
    let status: XSyncSettingsStatus | undefined;
    await loadXSyncStatus({
      deps: {
        auth: bgModules.auth,
        settings: bgModules.settings,
        errorHandling: bgModules.errorHandling,
        getUser: () => globalLogic.state.user,
      },
      signal: new AbortController().signal,
      setState: ({ xSyncStatus }) => {
        status = xSyncStatus;
      },
    });
    return status;
  });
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
