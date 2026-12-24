import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import { isDeterministicUserOwnedContentType } from "@app/common/features/core/utils/content/content-id-policy";
import type { ContentReferences } from "@app/common/features/page-interactions/types";
import { fetchWithInFilter } from "@app/common/features/core/utils/in-filter";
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

async function listSharedRootDescendantIds(params: {
  deps: GetContentReferencesContext;
  root: ContentEntityLookupRow;
  ownerUserId: string;
}): Promise<string[]> {
  if (params.root.type === "chatThread") {
    return runBoundaryEffect(
      params.deps.storage.sharing.getContentEntityReferenceContentIds({
        contentEntityId: params.root.id,
      }),
    );
  }

  if (params.root.type === "annotation") {
    const references: ContentReferences =
      await params.deps.storage.pageInteractions.getReferencedContentForUserLibraryEntry(
        params.ownerUserId,
        params.root.id,
      );
    return references.contentEntities
      .filter(
        (entity) => !(entity.type === "annotation" && entity.private === true),
      )
      .map((entity) => entity.id);
  }

  return [];
}

async function isAnnotationAttachedToSharedScope(params: {
  deps: GetContentReferencesContext;
  annotationId: string;
  isInSharedScope: (row: ContentEntityLookupRow) => boolean;
}): Promise<boolean> {
  const visitedIds = new Set([params.annotationId]);
  let annotationIds = [params.annotationId];

  for (
    let depth = 0;
    depth < MAX_ANNOTATION_ANCESTOR_DEPTH && annotationIds.length > 0;
    depth += 1
  ) {
    const targetIds = (
      await Promise.all(
        annotationIds.map((contentEntityId) =>
          runBoundaryEffect(
            params.deps.storage.sharing.getContentEntityReferenceContentIds({
              contentEntityId,
            }),
          ),
        ),
      )
    )
      .flat()
      .filter((id) => !visitedIds.has(id));
    if (targetIds.length === 0) {
      return false;
    }

    const targetRows =
      await params.deps.storage.pageInteractions.listContentEntityLookupRows([
        ...new Set(targetIds),
      ]);
    if (targetRows.some(params.isInSharedScope)) {
      return true;
    }

    targetIds.forEach((id) => visitedIds.add(id));
    annotationIds = targetRows
      .filter((row) => row.type === "annotation")
      .map((row) => row.id);
  }

  return false;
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
export async function resolveContentIdsWithinSharedScope(
  params: SharedContentScope & {
    requestedContentIds: string[];
  },
): Promise<Map<string, string>> {
  const { deps, requestedContentIds, rootContentEntityId } = params;
  const resolvedIds = new Map<string, string>();
  const requestedIds = new Set(requestedContentIds);
  if (requestedIds.delete(rootContentEntityId)) {
    resolvedIds.set(rootContentEntityId, rootContentEntityId);
  }
  if (requestedIds.size === 0) {
    return resolvedIds;
  }

  const [root] =
    await deps.storage.pageInteractions.listContentEntityLookupRows([
      rootContentEntityId,
    ]);
  if (!root) {
    throw new Error(OUTSIDE_SHARED_SCOPE_ERROR);
  }

  const scopeIds = new Set([
    root.id,
    ...(await listSharedRootDescendantIds({
      deps,
      root,
      ownerUserId: params.ownerUserId,
    })),
  ]);
  const lookupIds = [...new Set([...scopeIds, ...requestedIds])];
  const rows =
    requestedIds.size === 1
      ? await deps.storage.pageInteractions.listContentEntityLookupRows(
          lookupIds,
        )
      : await fetchWithInFilter({
          ids: lookupIds,
          fetchByIds: (ids) =>
            deps.storage.pageInteractions.listContentEntityLookupRows(ids),
        });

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

    const [privateAnnotationId] = await runBoundaryEffect(
      deps.storage.sharing.listPrivateAnnotationIds([requested.id]),
    );
    if (privateAnnotationId && requested.user_id !== deps.userId) {
      continue;
    }

    if (
      await isAnnotationAttachedToSharedScope({
        deps,
        annotationId: requested.id,
        isInSharedScope: (row) => findScopeId(row) != null,
      })
    ) {
      resolvedIds.set(requested.id, requested.id);
    }
  }

  return resolvedIds;
}

export async function resolveContentIdWithinSharedScope(
  params: SharedContentScope & {
    requestedContentId: string;
  },
): Promise<string> {
  const { requestedContentId, ...scope } = params;
  const resolvedIds = await resolveContentIdsWithinSharedScope({
    ...scope,
    requestedContentIds: [requestedContentId],
  });
  const resolvedId = resolvedIds.get(requestedContentId);
  if (!resolvedId) {
    throw new Error(OUTSIDE_SHARED_SCOPE_ERROR);
  }

  return resolvedId;
}
