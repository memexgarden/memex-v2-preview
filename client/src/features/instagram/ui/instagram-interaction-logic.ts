import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import {
  isInstagramSaveType,
  type InstagramSaveType,
} from "@app/common/features/content-tags/types";
import {
  SETTINGS_CONFIG,
  type UserSettings,
} from "@app/common/features/users/types";
import {
  isAccountChangedError,
  readSessionUserId,
  requireSessionUserId,
} from "@/features/core/utils/require-current-account";
import { trackAccount } from "@/features/core/utils/track-account";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";

export interface InstagramInteractionLogicDependencies {
  bgModules: Pick<
    BackgroundModuleRemoteInterfaces,
    "auth" | "errorHandling" | "pageInteractions" | "settings"
  >;
  readUser: () => { id: string } | null | undefined;
}

export interface InstagramInteractionLogicState {}

export class InstagramInteractionLogic extends Logic<
  InstagramInteractionLogicDependencies,
  InstagramInteractionLogicState,
  ExtUIEvent
> {
  private notificationEvents: EventEmitter<ExtUIEvent> | undefined;

  constructor(deps: InstagramInteractionLogicDependencies) {
    super({
      deps,
      initialState: {},
    });
  }

  attachEvents(events: EventEmitter<ExtUIEvent>): void {
    this.notificationEvents = events;
  }

  saveInstagramViaInteraction(params: {
    url: string;
    saveType: InstagramSaveType;
  }): Promise<void> {
    return runBoundaryEffect(
      saveInstagramInteractionEffect({
        ...params,
        deps: this.deps,
        getNotificationEvents: () => this.notificationEvents,
      }),
    );
  }
}

function getDefaultEnabledSaveTypes(): InstagramSaveType[] {
  return [...SETTINGS_CONFIG.instagramIntegration.config.enabledSaveTypes];
}

function resolveEnabledSaveTypes(
  settings: Pick<UserSettings, "instagramIntegration"> | null | undefined,
): InstagramSaveType[] {
  const enabledSaveTypes =
    settings?.instagramIntegration?.config?.enabledSaveTypes;
  if (!Array.isArray(enabledSaveTypes)) {
    return getDefaultEnabledSaveTypes();
  }

  return Array.from(new Set(enabledSaveTypes.filter(isInstagramSaveType)));
}

/** The user saved this post on Instagram, so the save finishes after a stop. */
function saveInstagramInteractionEffect({
  url,
  saveType,
  deps,
  getNotificationEvents,
}: {
  url: string;
  saveType: InstagramSaveType;
  deps: InstagramInteractionLogicDependencies;
  getNotificationEvents: () => EventEmitter<ExtUIEvent> | undefined;
}): Effect.Effect<void, unknown> {
  const { bgModules, readUser } = deps;
  const userId = readUser()?.id;
  const isSameAccount = trackAccount(() => ({ user: readUser() }));
  let saveRequest: { id: string; url: string } | undefined;
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const owner = userId ?? (yield* readSessionUserId(bgModules.auth));
      const settings = yield* Effect.tryPromise({
        try: () => bgModules.settings.getSettingsForSettingsRoute(),
        catch: (error) => error,
      });
      if (!resolveEnabledSaveTypes(settings).includes(saveType)) {
        return;
      }
      yield* requireSessionUserId(bgModules.auth, owner);

      const pendingRequest = { id: generateUUID(), url };
      saveRequest = pendingRequest;
      getNotificationEvents()?.emitDetached({
        type: "showSaveNotification",
        notificationType: "instagram",
        status: "saving",
        saveRequest: pendingRequest,
      });
      const entity = yield* Effect.tryPromise({
        try: () =>
          bgModules.pageInteractions.saveContentEntity({
            data: { url },
            expectedUserId: owner,
          }),
        catch: (error) => error,
      });
      getNotificationEvents()?.emitDetached({
        type: "showSaveNotification",
        notificationType: "instagram",
        status: "success",
        saveRequest: { ...pendingRequest, entity },
      });
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "save-instagram-via-interaction",
              errorClass: "red",
            },
          });
          if (saveRequest) {
            getNotificationEvents()?.emitDetached({
              type: "showSaveNotification",
              notificationType: "instagram",
              status: "error",
              saveRequest,
            });
          }
          // The next account does not see a failure of this one.
          if (isAccountChangedError(error) || !isSameAccount()) return;
          // A database failure is a plain object without a text for the user.
          const reason = error instanceof Error ? `: ${error.message}` : "";
          getNotificationEvents()?.emitDetached({
            type: "showError",
            errorCategory: "red",
            message: `Error saving Instagram post (${saveType})${reason}`,
          });
        }),
      ),
    ),
  );
}
