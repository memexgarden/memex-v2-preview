import type { TaskState } from "@app/common/features/core/logic/logic";
import type { UserDoc } from "@app/common/features/users/types";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import type { ExtUIEvent } from "@/ui-scripts/types";
import { TagsGlobalLogicPluginState } from "@/features/tag-picker/logic-plugin";
import type { LibraryResourceSnapshot } from "@app/common/features/library-resources/types";
import type { TagFolder } from "@/features/tag-picker/types";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUIBootControllerDeps = Pick<
  GlobalUIPartDeps,
  | "bgModules"
  | "confirmCachedUserSession"
  | "events"
  | "getInputs"
  | "getSignal"
  | "getState"
  | "loadCurrentUserState"
  | "loadCurrentUserStateFromBootBundle"
  | "plugins"
  | "reportContentProcessingError"
  | "services"
  | "setUserState"
  | "startCurrentUserBootBundle"
  | "takeLibraryBootBundle"
>;

/**
 * Runs the startup of the signed-in user and the library resources load.
 * When the Logic defers startup until the first search settles, it holds
 * that work and starts it on release.
 */
export class GlobalUIBootController {
  constructor(private readonly deps: GlobalUIBootControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  private get signal() {
    return this.deps.getSignal();
  }

  private get currentInputs() {
    return this.deps.getInputs();
  }

  /** The loaded tags and views are the empty set of a signed-out state, not a user's. */
  private hasSignedOutLibraryResources = false;
  private loadLibraryResourcesPromise: Promise<LibraryResourceSnapshot> | null =
    null;
  deferredBootBundleReleased = false;
  private deferredBootBundlePending = false;
  private deferredBootBundleCachedUserId: string | null = null;
  private deferredBootBundleOptions: { hasAuthSession?: boolean } | undefined;
  private deferredLibraryResourcesPending = false;
  private deferredBootReleasePromise: Promise<void> | null = null;
  private resolveDeferredBootRelease: (() => void) | null = null;

  /** Drops the deferred boot work and releases its waiters on cleanup. */
  cleanUp(): void {
    this.deferredBootBundlePending = false;
    this.deferredLibraryResourcesPending = false;
    this.deferredBootBundleCachedUserId = null;
    this.deferredBootBundleOptions = undefined;
    const resolveRelease = this.resolveDeferredBootRelease;
    this.resolveDeferredBootRelease = null;
    this.deferredBootReleasePromise = null;
    resolveRelease?.();
  }

  isDeferredBootBundleReleased(): boolean {
    return this.deferredBootBundleReleased;
  }

  /** Holds the library resources load until the deferred startup is released. */
  markDeferredLibraryResourcesPending(): void {
    this.deferredLibraryResourcesPending = true;
  }

  shouldDeferInitialBootBundle(): boolean {
    return (
      this.currentInputs.deferBootBundleUntilSearchSettled === true &&
      !this.deferredBootBundleReleased
    );
  }

  /**
   * Resolves when deferred startup work is released or during cleanup.
   * Resolves immediately when this Logic has no deferred startup work.
   */
  whenDeferredBootReleased = (): Promise<void> => {
    if (!this.shouldDeferInitialBootBundle()) {
      return Promise.resolve();
    }
    if (this.deferredBootReleasePromise == null) {
      this.deferredBootReleasePromise = new Promise<void>((resolve) => {
        this.resolveDeferredBootRelease = resolve;
      });
    }
    return this.deferredBootReleasePromise;
  };

  /**
   * Starts any startup bundle or library resource read that waited for the
   * initial dashboard search stream to complete. Safe to call multiple times.
   */
  releaseDeferredBootBundle = (options?: {
    triggeredByLibraryLoad?: boolean;
  }): void => {
    const hadDeferredBundle = this.deferredBootBundlePending;
    const hadDeferredLibrary = this.deferredLibraryResourcesPending;
    this.deferredBootBundleReleased = true;
    this.deferredBootBundlePending = false;
    this.deferredLibraryResourcesPending = false;
    const resolveRelease = this.resolveDeferredBootRelease;
    this.resolveDeferredBootRelease = null;
    this.deferredBootReleasePromise = null;
    resolveRelease?.();

    if (this.signal.aborted) {
      return;
    }
    const signal = this.signal;

    if (hadDeferredBundle) {
      const cachedUserId = this.deferredBootBundleCachedUserId;
      const bootOptions = this.deferredBootBundleOptions;
      this.deferredBootBundleCachedUserId = null;
      this.deferredBootBundleOptions = undefined;
      const bootBundle = this.deps.startCurrentUserBootBundle();
      if (cachedUserId != null) {
        void this.deps
          .confirmCachedUserSession(cachedUserId, bootBundle, bootOptions)
          .catch((error: unknown) => {
            if (!this.signal.aborted) {
              this.deps.reportContentProcessingError(
                error,
                "global-ui-state:confirm-cached-user-session",
              );
            }
          });
      }
      if (!options?.triggeredByLibraryLoad) {
        void this.loadLibraryResourcesIntoGlobalCache().catch((error) => {
          if (!signal.aborted) {
            this.deps.services.logger.error(
              "Failed to initialize library resources",
              { error },
            );
          }
        });
      }
      return;
    }

    if (hadDeferredLibrary && !options?.triggeredByLibraryLoad) {
      void this.loadLibraryResourcesIntoGlobalCache().catch((error) => {
        if (!signal.aborted) {
          this.deps.services.logger.error(
            "Failed to initialize library resources",
            { error },
          );
        }
      });
    }
  };

  /**
   * Shows the profile cached at the last sign-in at once and treats its
   * session as valid. The hydration then runs in the background: it renews
   * an expired token, applies the fresh profile, and on a lost session sets
   * the user to signed out, which sends the app to the auth page.
   *
   * When `deferBootBundleUntilSearchSettled` is active:
   * - With a cached profile (reload), the entire boot bundle waits until the
   *   initial search stream completes (or an earlier user interaction).
   * - Without a cached profile (cold visit), only the small page user profile
   *   is fetched early via `memex_get_page_user_profile` so cards have user
   *   id and settings, while `list_library_resources` still waits.
   */
  async bootstrapCurrentUserState(options?: {
    hasAuthSession?: boolean;
    deferBootBundle?: boolean;
  }): Promise<void> {
    const shouldDefer =
      options?.deferBootBundle === true && this.shouldDeferInitialBootBundle();
    const bootBundle = shouldDefer
      ? null
      : this.deps.startCurrentUserBootBundle();
    let cachedUser: UserDoc | null = null;
    try {
      cachedUser =
        await this.deps.bgModules.auth.readCachedCurrentUserForBoot();
    } catch (error) {
      this.deps.reportContentProcessingError(
        error,
        "global-ui-state:read-cached-user-for-boot",
      );
    }
    if (cachedUser == null) {
      if (bootBundle != null) {
        await this.deps.loadCurrentUserStateFromBootBundle(bootBundle, options);
      } else {
        // Split cold boot: fetch only the profile early; keep library
        // resources deferred until search settles or user interacts.
        await this.deps.loadCurrentUserState(options);
      }
      return;
    }
    this.deps.setUserState(cachedUser, true, { trustUserEntitlements: true });
    if (bootBundle == null) {
      if (this.deferredBootBundleReleased) {
        const releasedBootBundle = this.deps.startCurrentUserBootBundle();
        void this.deps
          .confirmCachedUserSession(cachedUser.id, releasedBootBundle, options)
          .catch((error: unknown) => {
            if (!this.signal.aborted) {
              this.deps.reportContentProcessingError(
                error,
                "global-ui-state:confirm-cached-user-session",
              );
            }
          });
      } else {
        this.deferredBootBundlePending = true;
        this.deferredBootBundleCachedUserId = cachedUser.id;
        this.deferredBootBundleOptions = options;
      }
      return;
    }
    void this.deps
      .confirmCachedUserSession(cachedUser.id, bootBundle, options)
      .catch((error: unknown) => {
        if (!this.signal.aborted) {
          this.deps.reportContentProcessingError(
            error,
            "global-ui-state:confirm-cached-user-session",
          );
        }
      });
  }

  private getCurrentLibraryResourceSnapshot(): LibraryResourceSnapshot {
    return {
      views: this.deps.plugins.views.state.views,
      tags: Object.values(this.deps.plugins.tags.state.tagEntities),
      tagFolders: Object.values(this.deps.plugins.tags.state.tagFolders),
      tagsIncluded: this.deps.plugins.tags.state.loadState === "success",
    };
  }

  private applyLibraryResourceSnapshot(
    resources: LibraryResourceSnapshot,
    loadState: TaskState,
    loadError: string | null = null,
  ): void {
    const tagFolders = resources.tagFolders.reduce<Record<string, TagFolder>>(
      (acc, folder) => {
        acc[folder.id] = folder;
        return acc;
      },
      {},
    );

    if (resources.tagsIncluded === false) {
      // Boot bundle omitted the full tag list: apply folders without
      // wiping cached browse_tags or claiming full tags have loaded.
      this.deps.plugins.tags.setCachedLibraryFolders({
        loadState,
        loadError,
        tagFolders,
        tags: resources.tags,
      });
    } else {
      const tagEntities = resources.tags.reduce<Record<string, TagEntity>>(
        (acc, tag) => {
          acc[tag.id] = tag;
          return acc;
        },
        {},
      );
      this.deps.plugins.tags.setCachedLibraryTags({
        loadState,
        loadError,
        foldersLoadState: loadState,
        foldersLoadError: loadError,
        tagEntities,
        tagFolders,
      });
    }
    this.deps.plugins.views.setCachedLibraryViews(
      resources.views,
      loadState,
      loadError,
    );
  }

  /**
   * Sets `loadState` on the tags and views plugins whose load state is one
   * of `replaced`, and keeps their cached tags and views as they are.
   */
  replaceLibraryResourceLoadState(
    replaced: readonly TaskState[],
    loadState: TaskState,
    options?: { includeFullTags?: boolean },
  ): void {
    const tagsState = this.deps.plugins.tags.state;
    const nextTagsUpdate: Partial<TagsGlobalLogicPluginState> = {};
    if (replaced.includes(tagsState.foldersLoadState)) {
      nextTagsUpdate.foldersLoadState = loadState;
      nextTagsUpdate.foldersLoadError = null;
    }
    if (
      options?.includeFullTags === true &&
      replaced.includes(tagsState.loadState)
    ) {
      nextTagsUpdate.loadState = loadState;
      nextTagsUpdate.loadError = null;
    }
    if (Object.keys(nextTagsUpdate).length > 0) {
      this.deps.plugins.tags.setCachedLibraryTags(nextTagsUpdate);
    }
    const viewsState = this.deps.plugins.views.state;
    if (replaced.includes(viewsState.loadState)) {
      this.deps.plugins.views.setCachedLibraryViews(
        viewsState.views,
        loadState,
      );
    }
  }

  loadLibraryResourcesIntoGlobalCache = async (
    options: { force?: boolean; requireFullTags?: boolean } = {},
  ): Promise<LibraryResourceSnapshot> => {
    // The empty set loaded before sign-in does not count as the user's.
    const hasLoadedResourcesForCurrentUser =
      !this.hasSignedOutLibraryResources || this.state.user == null;
    const hasSatisfiedTagsRequirement =
      options.requireFullTags === true
        ? this.deps.plugins.tags.state.loadState === "success"
        : this.deps.plugins.tags.state.foldersLoadState === "success";
    if (
      !options.force &&
      hasLoadedResourcesForCurrentUser &&
      hasSatisfiedTagsRequirement &&
      this.deps.plugins.views.state.loadState === "success"
    ) {
      return this.getCurrentLibraryResourceSnapshot();
    }

    if (!options.force && this.loadLibraryResourcesPromise) {
      const pendingResult = await this.loadLibraryResourcesPromise;
      if (
        options.requireFullTags !== true ||
        pendingResult.tagsIncluded !== false
      ) {
        return pendingResult;
      }
    }

    if (!this.state.user) {
      const emptyResources: LibraryResourceSnapshot = {
        views: [],
        tags: [],
        tagFolders: [],
        tagsIncluded: true,
      };
      this.applyLibraryResourceSnapshot(emptyResources, "success");
      this.hasSignedOutLibraryResources = true;
      return emptyResources;
    }

    if (
      typeof this.deps.bgModules.libraryResources?.listResources !== "function"
    ) {
      const emptyResources: LibraryResourceSnapshot = {
        views: [],
        tags: [],
        tagFolders: [],
        tagsIncluded: true,
      };
      this.applyLibraryResourceSnapshot(emptyResources, "success");
      return emptyResources;
    }

    if (
      !options.force &&
      (this.deferredBootBundlePending ||
        this.deferredLibraryResourcesPending ||
        this.shouldDeferInitialBootBundle())
    ) {
      this.releaseDeferredBootBundle({ triggeredByLibraryLoad: true });
    }

    const existingResources = this.getCurrentLibraryResourceSnapshot();
    const loadPromise = (async () => {
      // A reload keeps loaded tags and views in `success` until the new
      // ones replace them; only a plugin without them shows `running`.
      this.replaceLibraryResourceLoadState(["pristine", "error"], "running", {
        includeFullTags: options.requireFullTags === true,
      });

      let isReadingBootBundle = !options.force;
      try {
        const bootBundle = options.force
          ? null
          : await this.deps.takeLibraryBootBundle(
              this.state.user?.id.trim() ?? "",
            );
        isReadingBootBundle = false;
        const bootResources = bootBundle?.libraryResources ?? null;
        if (
          bootResources != null &&
          options.requireFullTags === true &&
          bootResources.tagsIncluded === false
        ) {
          this.applyLibraryResourceSnapshot(bootResources, "success");
        }
        const resources =
          bootResources != null &&
          (options.requireFullTags !== true ||
            bootResources.tagsIncluded !== false)
            ? bootResources
            : // oxlint-disable-next-line architecture/logic-signal -- This read is not cancelled because a restarted Logic that loads again without `force` waits for it through loadLibraryResourcesPromise.
              await this.deps.bgModules.libraryResources.listResources({
                scope: { type: "currentUser" },
              });
        this.applyLibraryResourceSnapshot(resources, "success");
        this.hasSignedOutLibraryResources = false;
        return resources;
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : String(error);
        this.applyLibraryResourceSnapshot(
          {
            ...existingResources,
            tagsIncluded: options.requireFullTags === true,
          },
          "error",
          errorMessage,
        );
        // The user bootstrap reports a failed boot bundle read.
        if (!isReadingBootBundle && !this.signal.aborted) {
          this.deps.reportContentProcessingError(
            error,
            "global-ui-state:library-resources-load",
          );
        }
        if (!this.signal.aborted) {
          this.deps.events.emitDetached({
            type: "showError",
            errorCategory: "yellow",
            message: "Could not load views and tags: " + errorMessage,
          } as ExtUIEvent);
        }
        throw error;
      }
    })();

    this.loadLibraryResourcesPromise = loadPromise;

    try {
      return await loadPromise;
    } finally {
      if (this.loadLibraryResourcesPromise === loadPromise) {
        this.loadLibraryResourcesPromise = null;
      }
    }
  };
}
