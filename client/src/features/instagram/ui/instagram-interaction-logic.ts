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
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";

export interface InstagramInteractionLogicDependencies {
  bgModules: Pick<
    BackgroundModuleRemoteInterfaces,
    "errorHandling" | "pageInteractions" | "settings"
  >;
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
  private saveInteractionEffect(params: {
    url: string;
    saveType: InstagramSaveType;
  }): Effect.Effect<void, unknown> {
    const { bgModules } = this.deps;
    return Effect.uninterruptible(
      Effect.gen({ self: this }, function* () {
        const settings = yield* Effect.tryPromise({
          try: () => bgModules.settings.getSettingsForSettingsRoute(),
          catch: (error) => error,
        });
        if (!this.resolveEnabledSaveTypes(settings).includes(params.saveType)) {
          return;
        }

        const saveRequest = { id: generateUUID(), url: params.url };
        this.notificationEvents?.emitDetached({
          type: "showSaveNotification",
          notificationType: "instagram",
          status: "saving",
          saveRequest,
        });
        const entity = yield* Effect.tryPromise({
          try: () =>
            bgModules.pageInteractions.saveContentEntity({
              data: { url: params.url },
            }),
          catch: (error) => error,
        }).pipe(
          Effect.tapError((error) =>
            Effect.sync(() => this.showSaveFailure(error, params, saveRequest)),
          ),
        );
        this.notificationEvents?.emitDetached({
          type: "showSaveNotification",
          notificationType: "instagram",
          status: "success",
          saveRequest: { ...saveRequest, entity },
        });
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() =>
            bgModules.errorHandling.events.emitDetached({
              type: "captureError",
              error,
              options: {
                context: "save-instagram-via-interaction",
                errorClass: "red",
              },
            }),
          ),
        ),
      ),
    );
  }

  private showSaveFailure(
    error: unknown,
    { saveType }: { saveType: InstagramSaveType },
    saveRequest: { id: string; url: string },
  ): void {
    const message = error instanceof Error ? error.message : String(error);
    this.notificationEvents?.emitDetached({
      type: "showSaveNotification",
      notificationType: "instagram",
      status: "error",
      saveRequest,
    });
    this.notificationEvents?.emitDetached({
      type: "showError",
      errorCategory: "red",
      message: `Error saving Instagram post (${saveType}): ${message}`,
    });
  }
}
