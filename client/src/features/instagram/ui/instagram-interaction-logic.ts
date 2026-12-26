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

  private getDefaultEnabledSaveTypes(): InstagramSaveType[] {
    return [...SETTINGS_CONFIG.instagramIntegration.config.enabledSaveTypes];
  }

  private resolveEnabledSaveTypes(
    settings: Pick<UserSettings, "instagramIntegration"> | null | undefined,
  ): InstagramSaveType[] {
    const enabledSaveTypes =
      settings?.instagramIntegration?.config?.enabledSaveTypes;
    if (!Array.isArray(enabledSaveTypes)) {
      return this.getDefaultEnabledSaveTypes();
    }

    return Array.from(new Set(enabledSaveTypes.filter(isInstagramSaveType)));
  }

  saveInstagramViaInteraction(params: {
    url: string;
    saveType: InstagramSaveType;
  }): Promise<void> {
    return runBoundaryEffect(this.saveInteractionEffect(params));
  }

  /** The user saved this post on Instagram, so the save finishes after a stop. */
  private saveInteractionEffect({
    url,
    saveType,
  }: {
    url: string;
    saveType: InstagramSaveType;
  }): Effect.Effect<void, unknown> {
    const { bgModules, readUser } = this.deps;
    const userId = readUser()?.id;
    const isSameAccount = trackAccount(() => ({ user: readUser() }));
    let saveRequest: { id: string; url: string } | undefined;
    return Effect.uninterruptible(
      Effect.gen({ self: this }, function* () {
        const owner = userId ?? (yield* readSessionUserId(bgModules.auth));
        const settings = yield* Effect.tryPromise({
          try: () => bgModules.settings.getSettingsForSettingsRoute(),
          catch: (error) => error,
        });
        if (!this.resolveEnabledSaveTypes(settings).includes(saveType)) {
          return;
        }
        yield* requireSessionUserId(bgModules.auth, owner);

        const pendingRequest = { id: generateUUID(), url };
        saveRequest = pendingRequest;
        this.notificationEvents?.emitDetached({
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
        this.notificationEvents?.emitDetached({
          type: "showSaveNotification",
          notificationType: "instagram",
          status: "success",
          saveRequest: { ...pendingRequest, entity },
        });
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: report a failed Instagram save even after the content script stops.
            bgModules.errorHandling.events.emitDetached({
              type: "captureError",
              error,
              options: {
                context: "save-instagram-via-interaction",
                errorClass: "red",
              },
            });
            if (saveRequest) {
              this.notificationEvents?.emitDetached({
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
            this.notificationEvents?.emitDetached({
              type: "showError",
              errorCategory: "red",
              message: `Error saving Instagram post (${saveType})${reason}`,
            });
          }),
        ),
      ),
    );
  }
}
