import type { TagEntity } from "@app/common/features/page-interactions/types";
import { mapWithConcurrency } from "../../core/utils/map-with-concurrency";
import type { MemexV1Projection } from "./contracts";
import { chunks } from "./memex-v1-migration-worker-helpers";
import { MIGRATION_SAVE_CONCURRENCY } from "./migration-item-save";
import { renewLease } from "./migration-lease";
import type {
  MigrationRun,
  MigrationWorkerContext,
} from "./migration-worker-context";

export async function persistTags(
  context: Pick<MigrationWorkerContext, "db" | "backendContext" | "lease">,
  {
    run,
    projection,
    workerId,
  }: {
    run: MigrationRun;
    projection: MemexV1Projection;
    workerId: string | null;
  },
): Promise<Map<string, string>> {
  const resolvedTagIds = new Map<string, string>();

  const tagsByName = new Map<string, MemexV1Projection["tags"]>();
  for (const tag of projection.tags) {
    const lookupKey = tag.name.trim().toLowerCase();
    const tags = tagsByName.get(lookupKey) ?? [];
    tags.push(tag);
    tagsByName.set(lookupKey, tags);
  }

  const { data: existingTags, error: existingTagsError } = await context.db
    .from("user_tags")
    .select("id")
    .eq("user_id", run.destination_user_id);
  if (existingTagsError) throw existingTagsError;
  const existingTagIds = new Set(existingTags?.map((tag) => tag.id));
  for (const tag of projection.tags) {
    if (existingTagIds.has(tag.id)) {
      resolvedTagIds.set(tag.id, tag.id);
    }
  }

  const missingTagGroups = [...tagsByName.values()].filter((tags) =>
    tags.every((tag) => !resolvedTagIds.has(tag.id)),
  );
  for (const tagGroups of chunks(missingTagGroups, 25)) {
    const saved = await mapWithConcurrency({
      items: tagGroups,
      concurrency: 25,
      mapper: async (tags) => {
        const tag = tags[0];
        const result =
          await context.backendContext.storage.pageInteractions.createTagEntity(
            {
              id: tag.id,
              name: tag.name,
              created_at: Date.parse(tag.createdAt),
              updated_at: Date.parse(tag.updatedAt),
            } as TagEntity,
            run.destination_user_id,
          );
        return { tags, id: result.id };
      },
    });
    for (const { tags, id } of saved) {
      for (const tag of tags) resolvedTagIds.set(tag.id, id);
    }
    await renewLease(context, run.id, workerId);
  }
  return resolvedTagIds;
}

export async function persistContentTagRelationships(
  context: Pick<MigrationWorkerContext, "db" | "backendContext" | "lease">,
  {
    run,
    projection,
    resolvedTagIds,
    resolvedContentIds,
    workerId,
  }: {
    run: MigrationRun;
    projection: MemexV1Projection;
    resolvedTagIds: Map<string, string>;
    resolvedContentIds: Map<string, string>;
    workerId: string | null;
  },
): Promise<void> {
  const relationships = [
    ...new Map(
      projection.contentTagRelationships.flatMap((relationship) => {
        const contentEntityId = resolvedContentIds.get(relationship.contentId);
        const tagId = resolvedTagIds.get(relationship.tagId);
        if (!contentEntityId || !tagId) return [];
        return [
          [`${contentEntityId}:${tagId}`, { contentEntityId, tagId }] as const,
        ];
      }),
    ).values(),
  ];
  for (const batch of chunks(relationships, MIGRATION_SAVE_CONCURRENCY)) {
    await mapWithConcurrency({
      items: batch,
      concurrency: MIGRATION_SAVE_CONCURRENCY,
      mapper: async ({ contentEntityId, tagId }) =>
        context.backendContext.storage.pageInteractions.addTagRelationship(
          contentEntityId,
          tagId,
          { user_id: run.destination_user_id },
        ),
    });
    await renewLease(context, run.id, workerId);
  }
}
