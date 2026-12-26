import { Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { isOnboardingTwitterUrl } from "@app/common/features/core/utils/onboarding/onboarding-tutorial-urls";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
import {
  isAccountChangedError,
  readSessionUserId,
  requireSessionUserId,
} from "@/features/core/utils/require-current-account";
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
      ? new TwitterInteractionLogic({
          bgModules,
          isOnboardingTwitterUrl,
          readUser: () => globalLogic.state.user,
        })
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
    /** Gives the account and its X sync status, and fails after another account signed in. */
    const prepareSave = (
      userId: string | undefined,
      isOneClickRepost?: Promise<boolean>,
    ) =>
      Effect.gen(function* () {
        const owner = userId ?? (yield* readSessionUserId(bgModules.auth));
        if (isOneClickRepost && !(yield* cacheRead(() => isOneClickRepost)))
          return null;
        yield* cacheRead(async () => xSyncStatusLoad);
        const xSyncStatus =
          isTwitterPage && !settings.state.xSyncStatus
            ? yield* readXSyncStatus({ bgModules, globalLogic })
            : settings.state.xSyncStatus;
        yield* requireSessionUserId(bgModules.auth, owner);
        return { userId: owner, xSyncStatus };
      });
    const unsubscribeTwitterInteractions = services.twitter.events.listen(
      ({ interaction, isOneClickRepost }) => {
        const userId = globalLogic.state.user?.id;
        // The person saved the post on X, so this ends also after a close.
        return runCacheRead(
          Effect.gen(function* () {
            const account = yield* prepareSave(userId, isOneClickRepost).pipe(
              Effect.tapError((error) =>
                Effect.sync(() => {
                  bgModules.errorHandling.events.emitDetached({
                    type: "captureError",
                    error,
                    options: {
                      context: "save-tweet-via-interaction",
                      errorClass: "red",
                    },
                  });
                  // The next account does not see a failure of this one.
                  if (isAccountChangedError(error)) return;
                  const message =
                    error instanceof Error ? error.message : String(error);
                  globalLogic.events.emitDetached({
                    type: "showError",
                    errorCategory: "red",
                    message: `Error saving tweet (${interaction.saveType}): ${message}`,
                  });
                }),
              ),
            );
            if (!account) return;
            yield* cacheRead(() =>
              twitterInteractionLogic.saveTweetViaInteraction({
                ...interaction,
                ...account,
              }),
            );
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
    readUser: () => globalLogic.state.user,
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
