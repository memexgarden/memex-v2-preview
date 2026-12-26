import { Effect, Semaphore } from "effect";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import type { CompleteOnboardingOutput } from "@app/common/features/onboarding/handlers/types";
import {
  applyOnboardingContentSavedEvent,
  applyOnboardingActionEvent,
  applyOnboardingAnnotationEvent,
  applyOnboardingOfferAction,
  applyOnboardingSummarizeEvent,
  completeOnboardingSubsteps,
} from "@app/common/features/core/utils/onboarding/onboarding-flow";
import type {
  OnboardingContentType,
  OnboardingPathDoc,
  OnboardingSubstepId,
} from "@app/common/features/onboarding/types";
import { resolveOnboardingFlowTargetFromUrl } from "@app/common/features/core/utils/onboarding/onboarding-flow-definitions";
import type {
  OnboardingBackgroundEvent,
  OnboardingBackgroundRemoteInterface,
  OnboardingBackgroundState,
} from "./types";
import type { OnboardingStorage } from "../storage/onboarding-storage";
import { applyAnnotationSaveProgress } from "../utils/annotation-save-progress";
import {
  currentUserForUpdate,
  queuePathUpdate,
  updateCurrentOnboardingPath,
  type CurrentPathUpdate,
} from "../utils/current-path-update";
import { listenForExtensionClicks } from "../utils/extension-click-listeners";
import {
  injectMissingContentScript,
  replaceContentScripts,
} from "../utils/extension-content-scripts";
import {
  openAutoUpdatePermissionPopup,
  openOptionsTab,
} from "../utils/extension-options-windows";
import {
  getPendingContentSave,
  keepRecordedProgress,
  startExtensionTutorialPath,
} from "../utils/onboarding-path-updates";

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

export interface Deps extends BackgroundModuleDeps {
  onboardingStorage: OnboardingStorage;
  skipExtensionSetup: boolean;
  updateCachedCurrentUserOnboardingPath: (
    onboardingPath: OnboardingPathDoc,
    expectedUserId?: string,
  ) => Promise<void>;
}

export class OnboardingBackgroundLogic extends LogicWithRPC<
  Deps,
  OnboardingBackgroundState,
  OnboardingBackgroundEvent,
  OnboardingBackgroundRemoteInterface
> {
  remoteInterface!: OnboardingBackgroundRemoteInterface;
  private inFlightInjectChecks = new Map<number, Promise<void>>();
  private readonly pathUpdates = Semaphore.makeUnsafe(1);
  private hasReloadCommandListener = false;

  constructor(deps: Deps) {
    super({ deps, initialState: {} });
    this.remoteInterface = this.createRemoteInterface({
      events: this.events,
      openOptionsPage: this.openOptionsPage,
      getCurrentOnboardingPath: this.getCurrentOnboardingPath,
      saveCurrentOnboardingPath: this.saveCurrentOnboardingPath,
      completeSubsteps: this.completeSubsteps,
      trackAction: this.trackAction,
      trackContentSaved: this.trackContentSaved,
      startExtensionTutorial: this.startExtensionTutorial,
      trackAnnotationSave: this.trackAnnotationSave,
      trackTwitterInteraction: this.trackTwitterInteraction,
      trackSummarizeStart: this.trackSummarizeStart,
      applyCurrentOfferAction: this.applyCurrentOfferAction,
      completeCurrentOnboarding: this.completeCurrentOnboarding,
      getTabId: this.getTabId,
      closeCurrentTab: this.closeCurrentTab,
      simulateUpdate: this.simulateUpdate,
      requestAutoUpdatePermission: this.requestAutoUpdatePermission,
      onAutoUpdatePermissionGranted: this.onAutoUpdatePermissionGranted,
    });
  }

  getCurrentOnboardingPath = (): Promise<OnboardingPathDoc | null> =>
    Effect.runPromise(
      Effect.gen({ self: this }, function* () {
        const { auth } = this.deps.services;
        const { user: users, pageInteractions } = this.deps.storage;
        const userId = (yield* call(() => auth.getCurrentUser()))?.uid;
        if (!userId) return null;

        const user = yield* call(() => users.getUser(userId));
        const path = user?.onboardingPath;
        if (path == null) return null;
        const pendingSave = getPendingContentSave(path);
        if (pendingSave == null) return path;
        const { contentType, contentTypes, startedAt } = pendingSave;
        const savedContent = yield* call(() =>
          pageInteractions.getLatestContentEntities(
            {
              limit: 1,
              filters: {
                tag_ids: [],
                contentTypes,
                timeRange: { start: startedAt },
              },
            },
            userId,
          ),
        );
        if (savedContent.length === 0) return path;
        const nextPath = yield* this.completeContentSave({
          contentType,
          expectedUserId: userId,
        });
        return nextPath ?? path;
      }),
    );

  private queuePathUpdate<T>(
    write: (userId: string) => Effect.Effect<T, unknown>,
    expectedUserId?: string,
  ) {
    return queuePathUpdate({
      auth: this.deps.services.auth,
      queue: this.pathUpdates,
      expectedUserId,
      write,
    });
  }

  private withCurrentOnboardingPath = <T>(params: {
    update: CurrentPathUpdate<T>["update"];
    expectedUserId?: string;
  }): Promise<T | null> => Effect.runPromise(this.updatePath(params));

  private updatePath<T>(params: {
    update: CurrentPathUpdate<T>["update"];
    expectedUserId?: string;
  }): Effect.Effect<T | null, unknown> {
    return this.queuePathUpdate(
      (expectedUserId) =>
        updateCurrentOnboardingPath({
          update: params.update,
          expectedUserId,
          auth: this.deps.services.auth,
          users: this.deps.storage.user,
          updateCachedPath: this.deps.updateCachedCurrentUserOnboardingPath,
          onPathChanged: (onboardingPath, userId) =>
            this.events.emitDetached({
              type: "onboardingPathChanged",
              userId,
              onboardingPath,
            }),
        }),
      params.expectedUserId,
    );
  }

  saveCurrentOnboardingPath = (
    path: OnboardingPathDoc,
    options?: { expectedUserId: string },
  ): Promise<OnboardingPathDoc> =>
    Effect.runPromise(
      this.queuePathUpdate(
        (expectedUserId) =>
          Effect.gen({ self: this }, function* () {
            const { user, userId } =
              yield* this.currentUserForUpdate(expectedUserId);
            const nextPath = keepRecordedProgress({
              path,
              recordedProgress: user?.onboardingPath?.progress ?? {},
            });
            yield* Effect.promise(() =>
              this.deps.storage.user.updateUser(userId, {
                onboardingPath: nextPath,
              }),
            );
            yield* this.publishPath(nextPath, userId);
            return nextPath;
          }),
        options?.expectedUserId,
      ),
    );

  completeSubsteps = (params: {
    substepIds: OnboardingSubstepId[];
    expectedUserId?: string;
  }): Promise<OnboardingPathDoc | null> => {
    return this.withCurrentOnboardingPath({
      expectedUserId: params.expectedUserId,
      update: ({ path }) => {
        const nextPath = completeOnboardingSubsteps({
          path,
          substepIds: params.substepIds,
          now: new Date().toISOString(),
        });

        return {
          path: nextPath,
          result: nextPath,
        };
      },
    });
  };

  trackAnnotationSave = (params: {
    newSelectors: Array<{
      id: string;
      metadata: Record<string, unknown>;
      targetContentId: string;
    }>;
  }): Promise<OnboardingPathDoc | null> => {
    return this.withCurrentOnboardingPath({
      update: ({ path, userId }) => {
        return applyAnnotationSaveProgress({
          path,
          userId,
          selectors: params.newSelectors,
          pageInteractions: this.deps.storage.pageInteractions,
        }).pipe(
          Effect.map((nextPath) => ({ path: nextPath, result: nextPath })),
        );
      },
    });
  };

  trackAction = (params: {
    action: "save-page" | "tag-page" | "open-search" | "save-image";
    url?: string;
  }): Promise<OnboardingPathDoc | null> => {
    return this.withCurrentOnboardingPath({
      update: ({ path }) => {
        const nextPath = applyOnboardingActionEvent({
          path,
          event: {
            kind: params.action,
            url: params.url,
          },
          now: new Date().toISOString(),
        });

        return {
          path: nextPath,
          result: nextPath,
        };
      },
    });
  };

  trackContentSaved = (params: {
    contentType: OnboardingContentType;
    expectedUserId?: string;
  }): Promise<OnboardingPathDoc | null> =>
    Effect.runPromise(this.completeContentSave(params));

  private completeContentSave(params: {
    contentType: OnboardingContentType;
    expectedUserId?: string;
  }): Effect.Effect<OnboardingPathDoc | null, unknown> {
    return this.updatePath({
      expectedUserId: params.expectedUserId,
      update: ({ path }) => {
        const nextPath = applyOnboardingContentSavedEvent({
          path,
          contentType: params.contentType,
          now: new Date().toISOString(),
        });
        if (JSON.stringify(nextPath) === JSON.stringify(path)) {
          return null;
        }
        return { path: nextPath, result: nextPath };
      },
    });
  }

  startExtensionTutorial = (
    expectedUserId?: string,
  ): Promise<OnboardingPathDoc | null> => {
    return this.withCurrentOnboardingPath({
      expectedUserId,
      update: ({ path }) => {
        if (
          path.status !== "in_progress" ||
          path.progress.onboarding_complete != null
        ) {
          return null;
        }
        const nextPath = startExtensionTutorialPath({
          path,
          now: new Date().toISOString(),
        });
        return { path: nextPath, result: nextPath };
      },
    });
  };

  trackTwitterInteraction = (params: {
    url: string;
    interaction: "save" | "like" | "bookmark" | "retweet";
  }): Promise<OnboardingPathDoc | null> => {
    return this.withCurrentOnboardingPath({
      update: ({ path }) => {
        const nextPath = applyOnboardingAnnotationEvent({
          path,
          event: {
            kind: "twitter-interaction",
            url: params.url,
            interaction: params.interaction,
          },
          now: new Date().toISOString(),
        });

        return {
          path: nextPath,
          result: nextPath,
        };
      },
    });
  };

  trackSummarizeStart = (params: {
    url: string;
  }): Promise<OnboardingPathDoc | null> => {
    return this.withCurrentOnboardingPath({
      update: ({ path }) => {
        const target = resolveOnboardingFlowTargetFromUrl(params.url);
        if (!target) {
          return null;
        }

        const nextPath = applyOnboardingSummarizeEvent({
          path,
          event: {
            kind: "summarize-thread-started",
            target,
          },
          now: new Date().toISOString(),
        });

        return {
          path: nextPath,
          result: nextPath,
        };
      },
    });
  };

  applyCurrentOfferAction = (params: {
    action: "dismiss" | "checkout-start" | "checkout-success";
  }) =>
    Effect.runPromise(
      this.queuePathUpdate((id) => this.applyOfferAction(params, id)),
    );

  private currentUserForUpdate(expectedUserId?: string) {
    return currentUserForUpdate({
      auth: this.deps.services.auth,
      users: this.deps.storage.user,
      expectedUserId,
    });
  }

  private publishPath(path: OnboardingPathDoc, userId: string) {
    return Effect.gen({ self: this }, function* () {
      yield* Effect.promise(() =>
        this.deps.updateCachedCurrentUserOnboardingPath(path, userId),
      );
      this.events.emitDetached({
        type: "onboardingPathChanged",
        onboardingPath: path,
        userId,
      });
    });
  }

  private applyOfferAction(
    params: {
      action: "dismiss" | "checkout-start" | "checkout-success";
    },
    expectedUserId: string,
  ) {
    return Effect.gen({ self: this }, function* () {
      const { user, userId } = yield* this.currentUserForUpdate(expectedUserId);
      if (!user?.onboardingPath || !user.entitlements) {
        return {
          path: user?.onboardingPath ?? null,
          entitlements: user?.entitlements ?? null,
        };
      }

      const result = applyOnboardingOfferAction({
        path: user.onboardingPath,
        entitlements: user.entitlements,
        userId,
        now: new Date().toISOString(),
        action: params.action,
      });

      yield* Effect.promise(() =>
        this.deps.storage.user.updateUser(userId, {
          onboardingPath: result.path,
        }),
      );
      yield* this.publishPath(result.path, userId);
      return result;
    });
  }

  completeCurrentOnboarding = (): Promise<CompleteOnboardingOutput | null> =>
    Effect.runPromise(
      Effect.gen({ self: this }, function* () {
        const { user, userId } = yield* this.currentUserForUpdate();
        if (!user?.onboardingPath) return null;
        const result = yield* call(() =>
          this.deps.services.cloudFunctions.callFunction(
            "complete-onboarding",
            {},
          ),
        );
        yield* this.publishPath(result.path, userId);
        return result;
      }),
    );

  private setupUpdateManagement() {
    const { webExtAPIs, wakeEvents } = this.deps;
    const backgroundEvent1 =
      wakeEvents?.updateAvailable ?? webExtAPIs.runtime.onUpdateAvailable;
    const backgroundListener1: Parameters<
      NonNullable<typeof backgroundEvent1>["addListener"]
    >[0] = (details) => {
      this.simulateUpdate({
        newVersion: details.version,
        reason: "updateAnnouncement",
      });
    };
    backgroundEvent1.addListener(backgroundListener1);
    this.registerCleanup(() =>
      backgroundEvent1.removeListener(backgroundListener1),
    );

    const backgroundEvent2 = webExtAPIs.tabs.onActivated;
    const backgroundListener2: Parameters<
      NonNullable<typeof backgroundEvent2>["addListener"]
    >[0] = (activeInfo) => this.checkAndInject(activeInfo.tabId);
    backgroundEvent2.addListener(backgroundListener2);
    this.registerCleanup(() =>
      backgroundEvent2.removeListener(backgroundListener2),
    );

    const backgroundEvent3 = wakeEvents?.tabLoaded ?? webExtAPIs.tabs.onUpdated;
    const backgroundListener3: Parameters<
      NonNullable<typeof backgroundEvent3>["addListener"]
    >[0] = async (tabId, changeInfo) => {
      if (changeInfo.status === "complete") {
        await this.checkAndInject(tabId);
      }
    };
    backgroundEvent3.addListener(backgroundListener3);
    this.registerCleanup(() =>
      backgroundEvent3.removeListener(backgroundListener3),
    );

    webExtAPIs.tabs.query({ active: true }, (tabs) =>
      Effect.runPromise(
        Effect.forEach(
          tabs,
          ({ id }) =>
            id ? Effect.promise(() => this.checkAndInject(id)) : Effect.void,
          { discard: true },
        ),
      ),
    );
  }

  simulateUpdate(params: {
    newVersion?: string;
    reason?: "update" | "updateAnnouncement";
  }): Promise<void> {
    const { webExtAPIs, contentScriptRpcClient, services } = this.deps;
    return Effect.runPromise(
      Effect.gen(function* () {
        yield* replaceContentScripts({
          newVersion: params.newVersion,
          webExtAPIs,
          contentScriptRpcClient,
          permissions: services.permissions,
          logger: services.logger,
        });
        if (params.reason === "updateAnnouncement") {
          webExtAPIs.runtime.reload();
        }
      }),
    );
  }

  private checkAndInject(tabId: number): Promise<void> {
    const existingRun = this.inFlightInjectChecks.get(tabId);
    if (existingRun) return existingRun;

    const { webExtAPIs, contentScriptRpcClient, services } = this.deps;
    const run = Effect.runPromise(
      injectMissingContentScript({
        tabId,
        webExtAPIs,
        contentScriptRpcClient,
        permissions: services.permissions,
        logger: services.logger,
      }),
    ).finally(() => this.inFlightInjectChecks.delete(tabId));
    this.inFlightInjectChecks.set(tabId, run);
    return run;
  }

  async openOptionsPage(params: { requestAutoUpdate?: boolean }) {
    await openOptionsTab({
      webExtAPIs: this.deps.webExtAPIs,
      requestAutoUpdate: params.requestAutoUpdate,
    });
  }

  async getTabId() {
    return this.rpcContext?.callingTabId ?? null;
  }

  closeCurrentTab(): Promise<void> {
    const tabId = this.rpcContext?.callingTabId;
    const { skipExtensionSetup, webExtAPIs } = this.deps;
    // The web app cannot close its page. Its stand-in for the tabs API would
    // only report the tab as closed, which stops the live updates of the page.
    if (tabId == null || skipExtensionSetup) return Promise.resolve();
    return Effect.runPromise(call(() => webExtAPIs.tabs.remove(tabId)));
  }

  requestAutoUpdatePermission(): Promise<void> {
    return Effect.runPromise(
      openAutoUpdatePermissionPopup({
        webExtAPIs: this.deps.webExtAPIs,
        tabId: this.rpcContext?.callingTabId,
      }),
    );
  }

  // Once permission is granted, we should try to inject into all tabs that are missing the script
  onAutoUpdatePermissionGranted = () =>
    this.simulateUpdate({ reason: "update" });

  setupEasyExtReload(): Promise<void> {
    return Effect.runPromise(this.setupEasyExtReloadEffect());
  }

  private setupEasyExtReloadEffect(): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { signal } = this;
      if (this.hasReloadCommandListener || signal.aborted) return;

      const { webExtAPIs, onboardingStorage } = this.deps;
      const onCommand = (command: string) => {
        if (command === "reload") {
          onboardingStorage.setReloadTabFlag(() => {
            webExtAPIs.runtime.reload();
          });
        }
      };
      webExtAPIs.commands.onCommand.addListener(onCommand);
      this.hasReloadCommandListener = true;
      this.registerCleanup(() => {
        webExtAPIs.commands.onCommand.removeListener(onCommand);
        this.hasReloadCommandListener = false;
      });

      const shouldReloadTab = yield* onboardingStorage.takeReloadTabFlag();
      if (signal.aborted || !shouldReloadTab) return;
      webExtAPIs.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs[0]?.id) {
          webExtAPIs.tabs.reload(tabs[0].id);
        }
      });
    });
  }

  protected async onInitialize(): Promise<void> {
    // `trackOnboardingContentSaves` in features/core/live/background-worker/common.ts tracks
    // saved content, so this module can load on first use.
    if (this.deps.skipExtensionSetup) {
      return;
    }

    const { webExtAPIs } = this.deps;
    const onboardingUrl = getMemexUrl("/auth");

    this.setupUpdateManagement();

    const backgroundEvent1 = webExtAPIs.runtime.onInstalled;
    const backgroundListener1: Parameters<
      NonNullable<typeof backgroundEvent1>["addListener"]
    >[0] = (details) => {
      if (details.reason === "update") {
        void this.simulateUpdate({
          newVersion: details.previousVersion,
          reason: "update",
        });
      }
    };
    backgroundEvent1.addListener(backgroundListener1);
    this.registerCleanup(() =>
      backgroundEvent1.removeListener(backgroundListener1),
    );

    this.registerCleanup(
      listenForExtensionClicks({
        ...this.deps,
        onboardingUrl,
        auth: this.deps.services.auth,
      }),
    );
  }
}
