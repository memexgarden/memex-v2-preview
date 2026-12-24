import { Effect } from "effect";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import { readPostgrestEffect } from "../../core/storage/backend-read-query";
import { attemptWrite } from "../../core/utils/attempt";
import { mapMutationsWithConcurrencyEffect } from "../../core/utils/map-with-concurrency";
import type { MemexV1Projection } from "./contracts";
import { chunks } from "./memex-v1-migration-worker-helpers";
import { MIGRATION_SAVE_CONCURRENCY } from "./migration-item-save";
import { confirmRunActive } from "./migration-run-state";
import type {
  MigrationRun,
  MigrationWorkerContext,
} from "./migration-worker-context";

export function persistTags(
  context: Pick<MigrationWorkerContext, "db" | "backendContext" | "activity">,
  {
    run,
    projection,
  }: {
    run: MigrationRun;
    projection: MemexV1Projection;
  },
): Effect.Effect<Map<string, string>, unknown> {
  return Effect.gen(function* () {
    const resolvedTagIds = new Map<string, string>();

    const tagsByName = new Map<string, MemexV1Projection["tags"]>();
    for (const tag of projection.tags) {
      const lookupKey = tag.name.trim().toLowerCase();
      const tags = tagsByName.get(lookupKey) ?? [];
      tags.push(tag);
      tagsByName.set(lookupKey, tags);
    }

    const existingTags = yield* readPostgrestEffect((signal) =>
      context.db
        .from("user_tags")
        .select("id")
        .eq("user_id", run.destination_user_id)
        .abortSignal(signal),
    );
    const existingTagIds = new Set(existingTags.map((tag) => tag.id));
    for (const tag of projection.tags) {
      if (existingTagIds.has(tag.id)) {
        resolvedTagIds.set(tag.id, tag.id);
      }
    }

    const missingTagGroups = [...tagsByName.values()].filter((tags) =>
      tags.every((tag) => !resolvedTagIds.has(tag.id)),
    );
    for (const tagGroups of chunks(missingTagGroups, 25)) {
      const saved = yield* mapMutationsWithConcurrencyEffect({
        items: tagGroups,
        concurrency: 25,
        mapper: (tags) => {
          const tag = tags[0];
          return attemptWrite(() =>
            context.backendContext.storage.pageInteractions.createTagEntity(
              {
                id: tag.id,
                name: tag.name,
                created_at: Date.parse(tag.createdAt),
                updated_at: Date.parse(tag.updatedAt),
              } as TagEntity,
              run.destination_user_id,
            ),
          ).pipe(Effect.map(({ id }) => ({ tags, id })));
        },
      });
      for (const { tags, id } of saved) {
        for (const tag of tags) resolvedTagIds.set(tag.id, id);
      }
      yield* confirmRunActive(context, run.id);
    }
    return resolvedTagIds;
  });
}

export function persistContentTagRelationships(
  context: Pick<MigrationWorkerContext, "db" | "backendContext" | "activity">,
  {
    run,
    projection,
    resolvedTagIds,
    resolvedContentIds,
  }: {
    run: MigrationRun;
    projection: MemexV1Projection;
    resolvedTagIds: Map<string, string>;
    resolvedContentIds: Map<string, string>;
  },
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const relationships = [
      ...new Map(
        projection.contentTagRelationships.flatMap((relationship) => {
          const contentEntityId = resolvedContentIds.get(
            relationship.contentId,
          );
          const tagId = resolvedTagIds.get(relationship.tagId);
          if (!contentEntityId || !tagId) return [];
          return [
            [
              `${contentEntityId}:${tagId}`,
              { contentEntityId, tagId },
            ] as const,
          ];
        }),
      ).values(),
    ];
    for (const batch of chunks(relationships, MIGRATION_SAVE_CONCURRENCY)) {
      yield* mapMutationsWithConcurrencyEffect({
        items: batch,
        concurrency: MIGRATION_SAVE_CONCURRENCY,
        mapper: ({ contentEntityId, tagId }) =>
          attemptWrite(() =>
            context.backendContext.storage.pageInteractions.addTagRelationship(
              contentEntityId,
              tagId,
              { user_id: run.destination_user_id },
            ),
          ),
      });
      yield* confirmRunActive(context, run.id);
    }
  });
}
