import { Effect } from "effect";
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
  createSelectionContextMenus,
  runContextMenuAction,
} from "../utils/context-menu-actions";
import {
  updateCurrentOnboardingPath,
  type CurrentPathUpdate,
} from "../utils/current-path-update";
import { openFromExtensionAction } from "../utils/extension-action-navigation";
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
  private pendingPathUpdate: Promise<unknown> = Promise.resolve();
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

  getCurrentOnboardingPath = async (): Promise<OnboardingPathDoc | null> => {
    const userId = (await this.deps.services.auth.getCurrentUser())?.uid;
    if (!userId) {
      return null;
    }

    const user = await this.deps.storage.user.getUser(userId);
    const path = user?.onboardingPath;
    if (path == null) return null;
    const pendingSave = getPendingContentSave(path);
    if (pendingSave == null) return path;
    const { contentType, contentTypes, startedAt } = pendingSave;
    const savedContent =
      await this.deps.storage.pageInteractions.getLatestContentEntities(
        {
          limit: 1,
          filters: {
            tag_ids: [],
            contentTypes,
            timeRange: { start: startedAt },
          },
        },
        userId,
      );
    if (savedContent.length === 0) return path;
    return (await this.trackContentSaved({ contentType })) ?? path;
  };

  private withCurrentOnboardingPath = <T>(
    params: Pick<CurrentPathUpdate<T>, "update">,
  ): Promise<T | null> => {
    const update = this.pendingPathUpdate
      .catch(() => undefined)
      .then(() =>
        Effect.runPromise(
          updateCurrentOnboardingPath({
            update: params.update,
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
        ),
      );
    this.pendingPathUpdate = update;
    return update;
  };

  saveCurrentOnboardingPath = (
    path: OnboardingPathDoc,
    options?: { expectedUserId: string },
  ): Promise<OnboardingPathDoc> => {
    const save = this.pendingPathUpdate
      .catch(() => undefined)
      .then(() => this.persistCurrentOnboardingPath(path, options));
    this.pendingPathUpdate = save;
    return save;
  };

  private async persistCurrentOnboardingPath(
    path: OnboardingPathDoc,
    options?: { expectedUserId: string },
  ): Promise<OnboardingPathDoc> {
    const userId = (await this.deps.services.auth.getCurrentUser())?.uid;
    if (!userId) {
      throw new Error("User ID is required");
    }
    if (options && options.expectedUserId !== userId) {
      throw new Error("The account changed before saving onboarding.");
    }

    const currentUser = await this.deps.storage.user.getUser(userId);
    path = keepRecordedProgress({
      path,
      recordedProgress: currentUser?.onboardingPath?.progress ?? {},
    });

    await this.deps.storage.user.updateUser(userId, {
      onboardingPath: path,
    });
    await this.deps.updateCachedCurrentUserOnboardingPath(path, userId);
    this.events.emitDetached({
      type: "onboardingPathChanged",
      onboardingPath: path,
      userId,
    });

    return path;
  }

  completeSubsteps = (params: {
    substepIds: OnboardingSubstepId[];
  }): Promise<OnboardingPathDoc | null> => {
    return this.withCurrentOnboardingPath({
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
  }): Promise<OnboardingPathDoc | null> => {
    return this.withCurrentOnboardingPath({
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
  };

  startExtensionTutorial = (): Promise<OnboardingPathDoc | null> => {
    return this.withCurrentOnboardingPath({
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
  }) => {
    const update = this.pendingPathUpdate
      .catch(() => undefined)
      .then(() => Effect.runPromise(this.applyOfferAction(params)));
    this.pendingPathUpdate = update;
    return update;
  };

  private currentUserForUpdate() {
    return Effect.gen({ self: this }, function* () {
      const authUser = yield* Effect.tryPromise({
        try: () => this.deps.services.auth.getCurrentUser(),
        catch: (error) => error,
      });
      if (!authUser?.uid)
        return yield* Effect.fail(new Error("User ID is required"));
      const user = yield* Effect.promise(() =>
        this.deps.storage.user.getUser(authUser.uid),
      );
      return { user, userId: authUser.uid };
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

  private applyOfferAction(params: {
    action: "dismiss" | "checkout-start" | "checkout-success";
  }) {
    return Effect.gen({ self: this }, function* () {
      const { user, userId } = yield* this.currentUserForUpdate();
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
        const result = yield* Effect.tryPromise({
          try: () =>
            this.deps.services.cloudFunctions.callFunction(
              "complete-onboarding",
              {},
            ),
          catch: (error) => error,
        });
        yield* this.publishPath(result.path, userId);
        return result;
      }),
    );

  private setupUpdateManagement() {
    const { webExtAPIs } = this.deps;
    const backgroundEvent1 = webExtAPIs.runtime.onUpdateAvailable;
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
    >[0] = async (activeInfo) => {
      await this.checkAndInject(activeInfo.tabId);
    };
    backgroundEvent2.addListener(backgroundListener2);
    this.registerCleanup(() =>
      backgroundEvent2.removeListener(backgroundListener2),
    );

    const backgroundEvent3 = webExtAPIs.tabs.onUpdated;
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

    webExtAPIs.tabs.query({ active: true }, async (tabs) => {
      for (const tab of tabs) {
        if (tab.id) {
          await this.checkAndInject(tab.id);
        }
      }
    });
  }

  async simulateUpdate(params: {
    newVersion?: string;
    reason?: "update" | "updateAnnouncement";
  }) {
    const { webExtAPIs, contentScriptRpcClient, services } = this.deps;
    await replaceContentScripts({
      newVersion: params.newVersion,
      webExtAPIs,
      contentScriptRpcClient,
      permissions: services.permissions,
      logger: services.logger,
    });

    if (params.reason === "updateAnnouncement") {
      webExtAPIs.runtime.reload();
    }
  }

  private async checkAndInject(tabId: number) {
    const existingRun = this.inFlightInjectChecks.get(tabId);
    if (existingRun) {
      await existingRun;
      return;
    }

    const { webExtAPIs, contentScriptRpcClient, services } = this.deps;
    const run = injectMissingContentScript({
      tabId,
      webExtAPIs,
      contentScriptRpcClient,
      permissions: services.permissions,
      logger: services.logger,
    });
    this.inFlightInjectChecks.set(tabId, run);
    try {
      await run;
    } finally {
      this.inFlightInjectChecks.delete(tabId);
    }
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
    return Effect.runPromise(
      Effect.tryPromise({
        try: () => webExtAPIs.tabs.remove(tabId),
        catch: (error) => error,
      }),
    );
  }

  requestAutoUpdatePermission(): Promise<void> {
    return Effect.runPromise(
      openAutoUpdatePermissionPopup({
        webExtAPIs: this.deps.webExtAPIs,
        tabId: this.rpcContext?.callingTabId,
      }),
    );
  }

  onAutoUpdatePermissionGranted = async () => {
    // Once permission is granted, we should try to inject into all tabs that are missing the script
    await this.simulateUpdate({ reason: "update" });
  };

  async setupEasyExtReload() {
    if (this.hasReloadCommandListener || this.signal.aborted) return;

    const { webExtAPIs } = this.deps;
    const onCommand = (command: string) => {
      if (command === "reload") {
        this.deps.onboardingStorage.setReloadTabFlag(() => {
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

    const shouldReloadTab =
      await this.deps.onboardingStorage.takeReloadTabFlag();
    if (!this.signal.aborted && shouldReloadTab) {
      webExtAPIs.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs[0]?.id) {
          webExtAPIs.tabs.reload(tabs[0].id);
        }
      });
    }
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

    const backgroundEvent2 = webExtAPIs.action.onClicked;
    const backgroundListener2: Parameters<
      NonNullable<typeof backgroundEvent2>["addListener"]
    >[0] = (tab) =>
      openFromExtensionAction({
        tab,
        onboardingUrl,
        auth: this.deps.services.auth,
        webExtAPIs,
        contentScriptRpcClient: this.deps.contentScriptRpcClient,
      });
    backgroundEvent2.addListener(backgroundListener2);
    this.registerCleanup(() =>
      backgroundEvent2.removeListener(backgroundListener2),
    );

    createSelectionContextMenus(webExtAPIs.contextMenus);

    const backgroundEvent3 = webExtAPIs.contextMenus.onClicked;
    const backgroundListener3: Parameters<
      NonNullable<typeof backgroundEvent3>["addListener"]
    >[0] = (info, tab) => {
      if (!tab?.id) {
        return;
      }
      runContextMenuAction({
        info,
        contextMenu: this.deps.contentScriptRpcClient({ tabId: tab.id })
          .contextMenu,
      });
    };
    backgroundEvent3.addListener(backgroundListener3);
    this.registerCleanup(() =>
      backgroundEvent3.removeListener(backgroundListener3),
    );
  }
}
