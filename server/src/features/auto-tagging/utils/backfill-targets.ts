import { Effect } from "effect";
import type { AutoTaggingBackfillTarget } from "@app/common/features/auto-tagging/types";
import { mapUserLibraryIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import type { FolderMember } from "@app/common/features/tag-picker/types";
import type {
  AutoTaggingBackfillCandidate,
  AutoTaggingBackfillRow,
} from "../storage/auto-tagging-storage";
import type { AutoTaggingStorageInterface } from "../storage/types";
import { readEffect } from "../../core/utils/read-effect";
import { resolveViewExpressionQueries } from "../../core/utils/qdrant-keyword-match";
import type { QdrantLexicalReader } from "../../search/types";

type ResourceBackfillTarget = Extract<
  AutoTaggingBackfillTarget,
  { type: "resources" }
>;

function normalizeIds(ids: readonly string[]): string[] {
  return [...new Set(ids.map((id) => id.trim()).filter((id) => id.length > 0))];
}

function isFolderMember(value: unknown): value is FolderMember {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    (record.type === "folder" ||
      record.type === "tag" ||
      record.type === "view")
  );
}

function resolveResourceBackfillTarget(params: {
  storage: AutoTaggingStorageInterface;
  userId: string;
  target: ResourceBackfillTarget;
}): Effect.Effect<ResourceBackfillTarget, unknown> {
  return Effect.gen(function* () {
    const tagIds = new Set(normalizeIds(params.target.tag_ids ?? []));
    const viewIds = new Set(normalizeIds(params.target.view_ids ?? []));
    const visitedFolderIds = new Set<string>();
    const pendingFolderIds = normalizeIds(params.target.folder_ids ?? []);

    while (pendingFolderIds.length > 0) {
      const nextFolderIds = normalizeIds(
        pendingFolderIds.splice(0, 500),
      ).filter((folderId) => !visitedFolderIds.has(folderId));
      if (nextFolderIds.length === 0) {
        continue;
      }
      nextFolderIds.forEach((folderId) => visitedFolderIds.add(folderId));

      const rows = yield* params.storage.listBackfillFolderRows(nextFolderIds);
      for (const row of rows) {
        if (row.userId !== params.userId && row.userId !== null) {
          continue;
        }
        for (const member of row.members) {
          if (!isFolderMember(member)) {
            continue;
          }
          if (member.type === "folder") {
            if (!visitedFolderIds.has(member.id)) {
              pendingFolderIds.push(member.id);
            }
          } else if (member.type === "tag") {
            tagIds.add(member.id);
          } else if (member.type === "view") {
            viewIds.add(member.id);
          }
        }
      }
    }

    return {
      type: "resources",
      include_library: params.target.include_library === true,
      tag_ids: [...tagIds],
      view_ids: [...viewIds],
    };
  });
}

export function resolveBackfillTarget(params: {
  storage: AutoTaggingStorageInterface;
  userId: string;
  target: AutoTaggingBackfillTarget;
}): Effect.Effect<AutoTaggingBackfillTarget, unknown> {
  return Effect.gen(function* () {
    if (params.target.type === "view") {
      return {
        type: "resources",
        view_ids: normalizeIds([params.target.view_id]),
      };
    }
    if (
      params.target.type === "library" ||
      params.target.type === "content_entities"
    ) {
      return params.target;
    }
    if (params.target.type === "resources") {
      return yield* resolveResourceBackfillTarget({
        storage: params.storage,
        userId: params.userId,
        target: params.target,
      });
    }
    return yield* Effect.fail(
      new Error("Invalid auto-tagging backfill target type"),
    );
  });
}

function canReadView(params: {
  storage: AutoTaggingStorageInterface;
  userId: string;
  viewId: string;
  viewOwnerId: string;
}): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
    if (params.viewOwnerId === params.userId) {
      return true;
    }
    const sharedResourceId = yield* params.storage.getSharedViewResourceId(
      params.viewId,
    );
    return sharedResourceId
      ? yield* params.storage.hasActiveSharedViewGrant({
          userId: params.userId,
          sharedResourceId,
        })
      : false;
  });
}

function listViewTargetContentEntityIds(params: {
  storage: AutoTaggingStorageInterface;
  userId: string;
  viewIds: string[];
  universeContentEntityIds: string[];
  qdrant?: QdrantLexicalReader;
}): Effect.Effect<string[], unknown> {
  return Effect.gen(function* () {
    const { qdrant } = params;
    const viewIds = normalizeIds(params.viewIds);
    if (viewIds.length === 0 || params.universeContentEntityIds.length === 0) {
      return [];
    }
    const contentEntityIds: string[] = [];
    for (const viewId of viewIds) {
      const view = yield* params.storage.getBackfillView(viewId);
      if (
        !view ||
        !view.expression ||
        !(yield* canReadView({
          storage: params.storage,
          userId: params.userId,
          viewId,
          viewOwnerId: view.userId,
        }))
      ) {
        continue;
      }
      const resolvedExpression = yield* readEffect((signal) =>
        resolveViewExpressionQueries({
          expression: view.expression,
          filter: {
            must: [{ key: "user_ids", match: { value: params.userId } }],
          },
          qdrant: qdrant && {
            queryGroupsBatch: (queries) =>
              qdrant.queryGroupsBatch(queries, { signal }),
          },
        }),
      );
      contentEntityIds.push(
        ...(yield* params.storage.listViewExpressionContentEntityIds({
          expression: resolvedExpression,
          viewOwnerId: view.userId,
          tagUserIds: normalizeIds([view.userId, params.userId]),
          universeContentEntityIds: params.universeContentEntityIds,
        })),
      );
    }
    return normalizeIds(contentEntityIds);
  });
}

function listResourceTargetContentEntityIds(params: {
  storage: AutoTaggingStorageInterface;
  userId: string;
  target: ResourceBackfillTarget;
  qdrant?: QdrantLexicalReader;
}): Effect.Effect<string[], unknown> {
  return Effect.gen(function* () {
    const viewIds = normalizeIds(params.target.view_ids ?? []);
    const universeContentEntityIds =
      viewIds.length > 0
        ? normalizeIds(
            yield* params.storage.listUserLibraryContentEntityIds(
              params.userId,
            ),
          )
        : [];
    const [tagContentEntityIds, viewContentEntityIds] = yield* Effect.all(
      [
        params.storage.listTagTargetContentEntityIds({
          userId: params.userId,
          tagIds: params.target.tag_ids ?? [],
        }),
        listViewTargetContentEntityIds({
          storage: params.storage,
          userId: params.userId,
          viewIds,
          universeContentEntityIds,
          qdrant: params.qdrant,
        }),
      ],
      { concurrency: "unbounded" },
    );

    return normalizeIds([...tagContentEntityIds, ...viewContentEntityIds]);
  });
}

function mapBackfillRowsToCandidates(params: {
  userId: string;
  rows: AutoTaggingBackfillRow[];
}): Effect.Effect<AutoTaggingBackfillCandidate[], unknown> {
  // Selector entities describe a target set. They are not taggable
  // content and must not enter the backfill queue.
  const taggableRows = params.rows.filter(
    (row) => row.contentType !== "selector",
  );
  return Effect.gen(function* () {
    const candidates = yield* Effect.forEach(
      taggableRows,
      (row) =>
        Effect.gen(function* () {
          return {
            userLibraryId:
              row.userLibraryId ??
              (yield* readEffect(() =>
                mapUserLibraryIdDeterministic({
                  userId: params.userId,
                  contentId: row.contentEntityId,
                }),
              )),
            contentEntityId: row.contentEntityId,
            contentType: row.contentType,
            contentTitle: row.contentTitle,
          };
        }),
      { concurrency: "unbounded" },
    );

    return [
      ...new Map(
        candidates.map((candidate) => [candidate.contentEntityId, candidate]),
      ).values(),
    ];
  });
}

export function listBackfillCandidates(params: {
  storage: AutoTaggingStorageInterface;
  userId: string;
  requestedTarget: AutoTaggingBackfillTarget;
  resolvedTarget: AutoTaggingBackfillTarget;
  qdrant?: QdrantLexicalReader;
}): Effect.Effect<AutoTaggingBackfillCandidate[], unknown> {
  return Effect.gen(function* () {
    if (params.requestedTarget.type === "library") {
      return yield* mapBackfillRowsToCandidates({
        userId: params.userId,
        rows: yield* params.storage.listSavedBackfillRows({
          userId: params.userId,
        }),
      });
    }
    if (params.resolvedTarget.type === "content_entities") {
      return yield* mapBackfillRowsToCandidates({
        userId: params.userId,
        rows: yield* params.storage.listContentEntityBackfillRows({
          userId: params.userId,
          contentEntityIds: normalizeIds(
            params.resolvedTarget.content_entity_ids,
          ),
        }),
      });
    }
    if (params.resolvedTarget.type === "resources") {
      const resourceContentEntityIds =
        yield* listResourceTargetContentEntityIds({
          storage: params.storage,
          userId: params.userId,
          target: params.resolvedTarget,
          qdrant: params.qdrant,
        });
      const contentEntityIds = params.resolvedTarget.include_library
        ? [
            ...(yield* params.storage.listUserLibraryContentEntityIds(
              params.userId,
            )),
            ...resourceContentEntityIds,
          ]
        : resourceContentEntityIds;
      return yield* mapBackfillRowsToCandidates({
        userId: params.userId,
        rows: yield* params.storage.listContentEntityBackfillRows({
          userId: params.userId,
          contentEntityIds,
        }),
      });
    }
    return yield* Effect.fail(
      new Error("Invalid resolved auto-tagging backfill target type"),
    );
  });
}
