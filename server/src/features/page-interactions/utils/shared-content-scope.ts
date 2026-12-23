import { Effect } from "effect";
import { isDeterministicUserOwnedContentType } from "@app/common/features/core/utils/content/content-id-policy";
import type { ContentReferences } from "@app/common/features/page-interactions/types";
import { fetchWithInFilter } from "@app/common/features/core/utils/in-filter";
import { readEffect } from "~/features/core/utils/read-effect";
import type { GetContentReferencesContext } from "./content-references-types";
import type { ContentEntityLookupRow } from "../storage/types";

const OUTSIDE_SHARED_SCOPE_ERROR =
  "Requested content is outside the shared scope";

const MAX_ANNOTATION_ANCESTOR_DEPTH = 32;

function getDeterministicContentKey(
  row: ContentEntityLookupRow,
): string | null {
  return isDeterministicUserOwnedContentType(row.type) && row.external_id
    ? `${row.type}:${row.external_id}`
    : null;
}

function listSharedRootDescendantIds(params: {
  deps: GetContentReferencesContext;
  root: ContentEntityLookupRow;
  ownerUserId: string;
}): Effect.Effect<string[], unknown> {
  return Effect.gen(function* () {
    if (params.root.type === "chatThread") {
      return yield* readEffect((signal) =>
        params.deps.storage.sharing.getContentEntityReferenceContentIds(
          {
            contentEntityId: params.root.id,
          },
          signal,
        ),
      );
    }

    if (params.root.type === "annotation") {
      const references: ContentReferences = yield* readEffect(() =>
        params.deps.storage.pageInteractions.getReferencedContentForUserLibraryEntry(
          params.ownerUserId,
          params.root.id,
        ),
      );
      return references.contentEntities
        .filter(
          (entity) =>
            !(entity.type === "annotation" && entity.private === true),
        )
        .map((entity) => entity.id);
    }

    return [];
  });
}

function isAnnotationAttachedToSharedScope(params: {
  deps: GetContentReferencesContext;
  annotationId: string;
  isInSharedScope: (row: ContentEntityLookupRow) => boolean;
}): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
    const visitedIds = new Set([params.annotationId]);
    let annotationIds = [params.annotationId];

    for (
      let depth = 0;
      depth < MAX_ANNOTATION_ANCESTOR_DEPTH && annotationIds.length > 0;
      depth += 1
    ) {
      const targetIds = (yield* Effect.forEach(
        annotationIds,
        (contentEntityId) =>
          readEffect((signal) =>
            params.deps.storage.sharing.getContentEntityReferenceContentIds(
              {
                contentEntityId,
              },
              signal,
            ),
          ),
        { concurrency: "unbounded" },
      ))
        .flat()
        .filter((id) => !visitedIds.has(id));
      if (targetIds.length === 0) {
        return false;
      }

      const targetRows = yield* readEffect((signal) =>
        params.deps.storage.pageInteractions.listContentEntityLookupRows(
          [...new Set(targetIds)],
          signal,
        ),
      );
      if (targetRows.some(params.isInSharedScope)) {
        return true;
      }

      targetIds.forEach((id) => visitedIds.add(id));
      annotationIds = targetRows
        .filter((row) => row.type === "annotation")
        .map((row) => row.id);
    }

    return false;
  });
}

type SharedContentScope = {
  deps: GetContentReferencesContext;
  rootContentEntityId: string;
  ownerUserId: string;
  noteUserIds: string[];
};

// A share authorizes its root, the same page under a collaborator's
// deterministic id, what a shared thread or note directly references, and notes
// by the share's participants attached to any of those.
export function resolveContentIdsWithinSharedScope(
  params: SharedContentScope & {
    requestedContentIds: string[];
  },
): Effect.Effect<Map<string, string>, unknown> {
  return Effect.gen(function* () {
    const { deps, requestedContentIds, rootContentEntityId } = params;
    const resolvedIds = new Map<string, string>();
    const requestedIds = new Set(requestedContentIds);
    if (requestedIds.delete(rootContentEntityId)) {
      resolvedIds.set(rootContentEntityId, rootContentEntityId);
    }
    if (requestedIds.size === 0) {
      return resolvedIds;
    }

    const [root] = yield* readEffect((signal) =>
      deps.storage.pageInteractions.listContentEntityLookupRows(
        [rootContentEntityId],
        signal,
      ),
    );
    if (!root) {
      return yield* Effect.fail(new Error(OUTSIDE_SHARED_SCOPE_ERROR));
    }

    const scopeIds = new Set([
      root.id,
      ...(yield* listSharedRootDescendantIds({
        deps,
        root,
        ownerUserId: params.ownerUserId,
      })),
    ]);
    const lookupIds = [...new Set([...scopeIds, ...requestedIds])];
    const rows =
      requestedIds.size === 1
        ? yield* readEffect((signal) =>
            deps.storage.pageInteractions.listContentEntityLookupRows(
              lookupIds,
              signal,
            ),
          )
        : yield* readEffect((signal) =>
            fetchWithInFilter({
              ids: lookupIds,
              fetchByIds: (ids) =>
                deps.storage.pageInteractions.listContentEntityLookupRows(
                  ids,
                  signal,
                ),
            }),
          );

    const scopeIdByDeterministicKey = new Map<string, string>();
    for (const row of rows) {
      const key = getDeterministicContentKey(row);
      if (key && scopeIds.has(row.id)) {
        scopeIdByDeterministicKey.set(key, row.id);
      }
    }
    const findScopeId = (row: ContentEntityLookupRow): string | undefined => {
      if (scopeIds.has(row.id)) {
        return row.id;
      }

      const key = getDeterministicContentKey(row);
      return key ? scopeIdByDeterministicKey.get(key) : undefined;
    };

    const noteUserIds = new Set([...params.noteUserIds, deps.userId]);
    for (const requested of rows) {
      if (!requestedIds.has(requested.id)) {
        continue;
      }

      const scopeId = findScopeId(requested);
      if (scopeId) {
        resolvedIds.set(requested.id, scopeId);
        continue;
      }

      if (
        requested.type !== "annotation" ||
        !requested.user_id ||
        !noteUserIds.has(requested.user_id)
      ) {
        continue;
      }

      const [privateAnnotationId] = yield* readEffect((signal) =>
        deps.storage.sharing.listPrivateAnnotationIds([requested.id], signal),
      );
      if (privateAnnotationId && requested.user_id !== deps.userId) {
        continue;
      }

      if (
        yield* isAnnotationAttachedToSharedScope({
          deps,
          annotationId: requested.id,
          isInSharedScope: (row) => findScopeId(row) != null,
        })
      ) {
        resolvedIds.set(requested.id, requested.id);
      }
    }

    return resolvedIds;
  });
}

export function resolveContentIdWithinSharedScope(
  params: SharedContentScope & {
    requestedContentId: string;
  },
): Effect.Effect<string, unknown> {
  return Effect.gen(function* () {
    const { requestedContentId, ...scope } = params;
    const resolvedIds = yield* resolveContentIdsWithinSharedScope({
      ...scope,
      requestedContentIds: [requestedContentId],
    });
    const resolvedId = resolvedIds.get(requestedContentId);
    if (!resolvedId) {
      return yield* Effect.fail(new Error(OUTSIDE_SHARED_SCOPE_ERROR));
    }

    return resolvedId;
  });
}
