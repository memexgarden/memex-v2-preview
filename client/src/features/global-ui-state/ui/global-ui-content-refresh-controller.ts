import { Effect } from "effect";
import { trackAccount } from "@/features/core/utils/track-account";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUIContentRefreshControllerDeps = Pick<
  GlobalUIPartDeps,
  | "addContentEntitiesToCache"
  | "bgModules"
  | "emitSharedEvent"
  | "getDashboardUrlImportController"
  | "getSignal"
  | "getState"
  | "loadNotesForContentId"
  | "plugins"
  | "reportContentChangesError"
>;

/**
 * Reads changed content entities again after a change broadcast, and reloads
 * the loaded notes when the cache must sync again.
 */
export class GlobalUIContentRefreshController {
  constructor(private readonly deps: GlobalUIContentRefreshControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  private get signal() {
    return this.deps.getSignal();
  }

  /**
   * Reads these content entities again and shows the result wherever they
   * appear. While URL imports are pending, also fetches unknown ids to match
   * and swap any pending placeholder by URL; unmatched unknown ids are ignored.
   */
  refreshContentEntities = (contentIds: string[]): Promise<void> => {
    const { signal } = this;
    return runCacheRead(this.readContentEntities(contentIds), signal).catch(
      (error) => {
        if (!signal.aborted) throw error;
      },
    );
  };

  private readContentEntities(
    contentIds: string[],
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const isSameAccount = trackAccount(() => this.state);
      const uniqueIds = [...new Set(contentIds)];
      const cachedIds = uniqueIds.filter(
        (id) => this.state.contentEntities[id] != null,
      );
      const urlImportController = this.deps.getDashboardUrlImportController();
      const unknownIds = urlImportController.hasRunningPendingImports()
        ? uniqueIds.filter((id) => this.state.contentEntities[id] == null)
        : [];
      const idsToFetch = [...cachedIds, ...unknownIds];
      if (idsToFetch.length === 0) {
        return;
      }
      const entities = yield* cacheRead(() =>
        this.deps.bgModules.pageInteractions.getContentEntities({
          contentIds: idsToFetch,
        }),
      );
      if (!isSameAccount()) {
        return;
      }
      const cachedIdSet = new Set(cachedIds);
      const entitiesToCache: ContentEntity[] = [];
      const updatedEntities: ContentEntity[] = [];
      const swappedPairs: Array<{
        pendingId: string;
        entity: ContentEntity;
      }> = [];

      for (const entity of entities) {
        const matchedPending =
          urlImportController.findMatchingRunningPending(entity);
        if (matchedPending) {
          entitiesToCache.push(entity);
          swappedPairs.push({
            pendingId: matchedPending.pendingId,
            entity,
          });
          continue;
        }
        if (cachedIdSet.has(entity.id)) {
          entitiesToCache.push(entity);
          updatedEntities.push(entity);
        }
      }
      if (entitiesToCache.length === 0) {
        return;
      }
      this.deps.addContentEntitiesToCache(entitiesToCache);
      for (const entity of entitiesToCache) {
        urlImportController.markEntityFetchedFromBroadcast(entity.id);
      }
      for (const pair of swappedPairs) {
        urlImportController.markSwappedFromBroadcast(
          pair.pendingId,
          pair.entity,
        );
      }
      for (const entity of updatedEntities) {
        this.deps.emitSharedEvent({ type: "entityUpdated", entity });
      }
      const refreshedTagIds = entitiesToCache.flatMap(
        (entity) => entity.tag_ids ?? [],
      );
      if (refreshedTagIds.length > 0) {
        yield* cacheRead(() =>
          this.deps.plugins.tags.ensureTagEntitiesLoaded(refreshedTagIds),
        );
      }
    });
  }

  /** Loads the notes of these entities again where they were loaded. */
  private reloadLoadedNotes(contentIds: string[]): void {
    for (const contentId of new Set(contentIds)) {
      if (this.state.notesLoadStateByContentEntityId[contentId] !== "success") {
        continue;
      }
      void this.deps
        .loadNotesForContentId(contentId, true)
        .catch((error) =>
          this.deps.reportContentChangesError(error, "reload-notes"),
        );
    }
  }

  async applyContentEntityChanges(entityIds: string[]): Promise<void> {
    this.reloadLoadedNotes(entityIds);
    this.deps.emitSharedEvent({ type: "contentEntitiesChanged", entityIds });
    await this.refreshContentEntities(entityIds);
  }

  resyncContentEntities(): void {
    this.reloadLoadedNotes(
      Object.keys(this.state.notesLoadStateByContentEntityId).filter(
        (contentId) => this.state.contentEntities[contentId] != null,
      ),
    );
    this.deps.emitSharedEvent({ type: "contentEntitiesResyncRequired" });
  }
}
