import { Effect, Result } from "effect";
import {
  cacheRead,
  runCacheRead,
  startCacheRead,
  type PendingCacheRead,
} from "@/features/core/utils/cache-read";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { isExpectedLoggedOutLoadError } from "@/features/core/utils/is-expected-logged-out-load-error";
import type {
  TagsGlobalLogicPluginState,
  TagFolder,
} from "@/features/tag-picker/types";
import type { LibraryResourceSnapshot } from "@app/common/features/library-resources/types";
import { getFailureReason } from "@/features/core/utils/is-fetch-transport-error";
import type { GlobalUIPartDeps } from "./global-ui-host";

function emptyLibrary(): LibraryResourceSnapshot {
  return { views: [], tags: [], tagFolders: [], tagsIncluded: true };
}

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

  private libraryRead: PendingCacheRead<LibraryResourceSnapshot> | null = null;
  private readonly activeLibraryReads = new Set<
    PendingCacheRead<LibraryResourceSnapshot>
  >();
  deferredBootBundleReleased = false;
  private deferredBootBundlePending = false;
  private deferredBootBundleCachedUserId: string | null = null;
  private deferredBootBundleOptions: { hasAuthSession?: boolean } | undefined;
  private deferredLibraryResourcesPending = false;
  private deferredBootReleasePromise: Promise<void> | null = null;
  private resolveDeferredBootRelease: (() => void) | null = null;

  /** Drops the deferred boot work and releases its waiters on cleanup. */
  cleanUp(): void {
    this.cancelLibraryReads();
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
            if (!signal.aborted) {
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
  bootstrapCurrentUserState(options?: {
    hasAuthSession?: boolean;
    deferBootBundle?: boolean;
  }): Promise<void> {
    const signal = this.signal;
    return runCacheRead(
      Effect.gen({ self: this }, function* () {
        const initialUserId = this.state.user?.id;
        const defer =
          options?.deferBootBundle === true &&
          this.shouldDeferInitialBootBundle();
        const bundle = defer ? null : this.deps.startCurrentUserBootBundle();
        const cached = yield* Effect.result(
          cacheRead(() =>
            this.deps.bgModules.auth.readCachedCurrentUserForBoot(),
          ),
        );
        if (initialUserId !== this.state.user?.id) return;
        if (Result.isFailure(cached)) {
          this.deps.reportContentProcessingError(
            cached.failure,
            "global-ui-state:read-cached-user-for-boot",
          );
        }
        const user = Result.isSuccess(cached) ? cached.success : null;
        if (!user) {
          if (bundle) {
            yield* cacheRead(() =>
              this.deps.loadCurrentUserStateFromBootBundle(bundle, options),
            );
          } else {
            yield* cacheRead(() => this.deps.loadCurrentUserState(options));
          }
          return;
        }
        this.deps.setUserState(user, true, { trustUserEntitlements: true });
        if (!bundle && !this.deferredBootBundleReleased) {
          this.deferredBootBundlePending = true;
          this.deferredBootBundleCachedUserId = user.id;
          this.deferredBootBundleOptions = options;
          return;
        }
        const confirmation = bundle ?? this.deps.startCurrentUserBootBundle();
        void this.deps
          .confirmCachedUserSession(user.id, confirmation, options)
          .catch((error: unknown) => {
            if (!signal.aborted)
              this.deps.reportContentProcessingError(
                error,
                "global-ui-state:confirm-cached-user-session",
              );
          });
      }),
      signal,
    );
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

  private cancelLibraryReads() {
    for (const read of this.activeLibraryReads) read.cancel();
    this.activeLibraryReads.clear();
    this.libraryRead = null;
  }

  resetLibrary(): void {
    this.cancelLibraryReads();
    this.applyLibraryResourceSnapshot(emptyLibrary(), "pristine");
  }

  loadLibraryResourcesIntoGlobalCache = (
    options: {
      force?: boolean;
      requireFullTags?: boolean;
      signal?: AbortSignal;
    } = {},
  ): Promise<LibraryResourceSnapshot> => {
    const owner = this.signal;
    return runCacheRead(
      Effect.gen({ self: this }, function* () {
        const full = options.requireFullTags === true;
        if (!options.force && this.isLibraryLoaded(full)) {
          return this.getCurrentLibraryResourceSnapshot();
        }

        if (!options.force) {
          while (this.libraryRead) {
            const pending = this.libraryRead;
            const snapshot = yield* cacheRead(() => pending.promise);
            if (!full || snapshot.tagsIncluded !== false) return snapshot;
          }
        }

        const userId = this.state.user?.id.trim();
        if (
          !userId ||
          typeof this.deps.bgModules.libraryResources?.listResources !==
            "function"
        ) {
          const empty = emptyLibrary();
          this.applyLibraryResourceSnapshot(empty, "success");
          return empty;
        }
        if (
          !options.force &&
          (this.deferredBootBundlePending ||
            this.deferredLibraryResourcesPending ||
            this.shouldDeferInitialBootBundle())
        ) {
          this.releaseDeferredBootBundle({ triggeredByLibraryLoad: true });
        }

        // A forced refresh replaces the publisher. Previous readers still own
        // their wait until the account changes or the Logic stops.
        const read: PendingCacheRead<LibraryResourceSnapshot> = startCacheRead(
          this.readLibrary({
            userId,
            full,
            force: !!options.force,
            current: () => this.libraryRead === read,
          }),
          owner,
        );
        this.activeLibraryReads.add(read);
        this.libraryRead = read;
        read.promise = read.promise.finally(() => {
          this.activeLibraryReads.delete(read);
          if (this.libraryRead === read) this.libraryRead = null;
        });
        return yield* cacheRead(() => read.promise);
      }),
      options.signal ?? owner,
    );
  };

  private isLibraryLoaded(full: boolean): boolean {
    const tags = this.deps.plugins.tags.state;
    return (
      (full ? tags.loadState : tags.foldersLoadState) === "success" &&
      this.deps.plugins.views.state.loadState === "success"
    );
  }

  private listLibraryResources() {
    return cacheRead(() =>
      this.deps.bgModules.libraryResources.listResources({
        scope: { type: "currentUser" },
      }),
    );
  }

  private readLibrary({
    userId,
    full,
    force,
    current,
  }: {
    userId: string;
    full: boolean;
    force: boolean;
    current(): boolean;
  }) {
    const { tags, views } = this.deps.plugins;
    const wasLoaded = this.isLibraryLoaded(full);
    let readingBundle = !force;
    return Effect.gen({ self: this }, function* () {
      this.replaceLibraryResourceLoadState(["pristine", "error"], "running", {
        includeFullTags: full,
      });
      let tagsChanged = tags.trackLibraryChanges();
      let viewsChanged = views.trackViewChanges();
      const bundle = force
        ? null
        : yield* cacheRead(() => this.deps.takeLibraryBootBundle(userId));
      readingBundle = false;
      let resources = bundle?.libraryResources;
      if (resources && full && resources.tagsIncluded === false) {
        if (current() && !tagsChanged() && !viewsChanged())
          this.applyLibraryResourceSnapshot(resources, "success");
        resources = undefined;
      }
      resources ??= yield* this.listLibraryResources();
      if (!current() || (!tagsChanged() && !viewsChanged())) return resources;

      // These lists can be older than a change that the user made meanwhile.
      yield* tags.waitForLibraryChanges();
      if (!current()) return resources;
      tagsChanged = tags.trackLibraryChanges();
      viewsChanged = views.trackViewChanges();
      resources = yield* this.listLibraryResources();
      if (!current() || !wasLoaded) return resources;
      // Only one more read. After another change the shown list stays.
      const shown = this.getCurrentLibraryResourceSnapshot();
      return {
        ...(tagsChanged() ? shown : resources),
        views: viewsChanged() ? shown.views : resources.views,
      };
    }).pipe(
      // Publish the signed-out result before either plugin settles its wait.
      Effect.catchIf(isExpectedLoggedOutLoadError, () =>
        Effect.succeed(emptyLibrary()),
      ),
      Effect.tap((resources) =>
        Effect.sync(() => {
          if (current())
            this.applyLibraryResourceSnapshot(resources, "success");
        }),
      ),
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (!current()) return;
          const message = getFailureReason(error);
          this.applyLibraryResourceSnapshot(
            { ...this.getCurrentLibraryResourceSnapshot(), tagsIncluded: full },
            "error",
            message,
          );
          // The user bootstrap reports a failed boot bundle read.
          if (!readingBundle) {
            this.deps.reportContentProcessingError(
              error,
              "global-ui-state:library-resources-load",
            );
          }
          this.deps.events.emitDetached({
            type: "showError",
            errorCategory: "yellow",
            message: "Could not load views and tags: " + message,
          } as ExtUIEvent);
        }),
      ),
    );
  }
}
