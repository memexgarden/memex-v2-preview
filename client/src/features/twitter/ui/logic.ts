import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { isAccountChangedError } from "@/features/core/utils/require-current-account";
import { trackAccount } from "@/features/core/utils/track-account";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import type { TwitterSaveType } from "@app/common/features/content-tags/types";
import type { OnboardingSubstepId } from "@app/common/features/onboarding/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { XSyncSettingsStatus } from "@/features/settings/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";

const ONBOARDING_SUBSTEP_BY_SAVE_TYPE: Partial<
  Record<TwitterSaveType, OnboardingSubstepId>
> = {
  like: "like-tweet",
  bookmark: "bookmark-tweet",
  retweet: "retweet-tweet",
};

export interface TwitterInteractionLogicDependencies {
  isOnboardingTwitterUrl(url: string): boolean;
  readUser: () => { id: string } | null | undefined;
  bgModules: Pick<
    BackgroundModuleRemoteInterfaces,
    "auth" | "errorHandling" | "pageInteractions"
  >;
}

export interface TwitterInteractionLogicState {}

interface TweetInteraction {
  url: string;
  saveType: TwitterSaveType;
  xSyncStatus?: XSyncSettingsStatus;
  /** The account that saved the post on X. */
  userId?: string;
}

export class TwitterInteractionLogic extends Logic<
  TwitterInteractionLogicDependencies,
  TwitterInteractionLogicState,
  ExtUIEvent
> {
  private notificationEvents: EventEmitter<ExtUIEvent> | undefined;

  constructor(deps: TwitterInteractionLogicDependencies) {
    super({
      deps,
      initialState: {},
    });
  }

  attachEvents(events: EventEmitter<ExtUIEvent>): void {
    this.notificationEvents = events;
  }

  saveTweetViaInteraction(params: TweetInteraction): Promise<void> {
    return runBoundaryEffect(
      saveTweetInteractionEffect({
        params,
        deps: this.deps,
        getNotificationEvents: () => this.notificationEvents,
      }),
    );
  }
}

function completeOnboardingSubstep({
  url,
  saveType,
  deps,
  getNotificationEvents,
}: {
  url: string;
  saveType: TwitterSaveType;
  deps: Pick<TwitterInteractionLogicDependencies, "isOnboardingTwitterUrl">;
  getNotificationEvents: () => EventEmitter<ExtUIEvent> | undefined;
}): void {
  const substepId = ONBOARDING_SUBSTEP_BY_SAVE_TYPE[saveType];
  if (substepId && deps.isOnboardingTwitterUrl(url)) {
    getNotificationEvents()?.emitDetached({
      type: "onboarding_completeSubsteps",
      substepIds: [substepId],
    });
  }
}

/** The user saved this post on X, so the save and its result finish after a stop. */
function saveTweetInteractionEffect({
  params,
  deps,
  getNotificationEvents,
}: {
  params: TweetInteraction;
  deps: TwitterInteractionLogicDependencies;
  getNotificationEvents: () => EventEmitter<ExtUIEvent> | undefined;
}): Effect.Effect<void, unknown> {
  const { saveType } = params;
  if (
    saveType !== "like" &&
    saveType !== "bookmark" &&
    saveType !== "retweet"
  ) {
    return Effect.void;
  }

  const { bgModules, readUser } = deps;
  const isSameAccount = trackAccount(() => ({ user: readUser() }));
  const saveRequest = { id: generateUUID(), url: params.url };
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const user = yield* Effect.tryPromise({
        try: () => bgModules.auth.getCachedCurrentUser(),
        catch: (error) => error,
      });
      const integration = user?.settings?.xIntegration?.config;
      const defaults = SETTINGS_CONFIG.xIntegration.config;
      if (
        !(integration?.enabled ?? defaults.enabled) ||
        !(integration?.enabledSaveTypes ?? defaults.enabledSaveTypes).includes(
          saveType,
        )
      ) {
        return;
      }
      const syncStatus = params.xSyncStatus;
      if (syncStatus) {
        if (syncStatus.state === "signed-out") return;
        if (
          syncStatus.state === "error" ||
          (user && user.id !== syncStatus.userId)
        ) {
          getNotificationEvents()?.emitDetached({
            type: "showError",
            errorCategory: "red",
            message:
              "Could not confirm X sync status. Reload this X tab and try again.",
          });
          return;
        }
        if (syncStatus.status.connected && syncStatus.status.enabled) {
          completeOnboardingSubstep({
            url: params.url,
            saveType,
            deps,
            getNotificationEvents,
          });
          return;
        }
      }

      getNotificationEvents()?.emitDetached({
        type: "showSaveNotification",
        notificationType: "tweet",
        status: "saving",
        saveRequest,
      });
      const receipt = yield* Effect.tryPromise({
        try: () =>
          bgModules.pageInteractions.saveTweetFromFeed({
            url: params.url,
            saveType,
            expectedUserId: params.userId,
          }),
        catch: (error) => error,
      });
      getNotificationEvents()?.emitDetached({
        type: "showSaveNotification",
        notificationType: "tweet",
        status: "success",
        saveRequest: {
          ...saveRequest,
          processingRequestId: receipt.processingRequestId,
        },
      });
      completeOnboardingSubstep({
        url: params.url,
        saveType,
        deps,
        getNotificationEvents,
      });
    }).pipe(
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
          const message =
            error instanceof Error ? error.message : String(error);
          getNotificationEvents()?.emitDetached({
            type: "showSaveNotification",
            notificationType: "tweet",
            status: "error",
            saveRequest,
          });
          // The next account does not see a failure of this one.
          if (isAccountChangedError(error) || !isSameAccount()) return;
          getNotificationEvents()?.emitDetached({
            type: "showError",
            errorCategory: "red",
            message: `Error saving tweet (${params.saveType}): ${message}`,
          });
        }),
      ),
    ),
  );
}
