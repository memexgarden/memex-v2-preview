import { Effect } from "effect";
import {
  mergeContentEntityReferences,
  type ContentEntity,
} from "@app/common/features/page-interactions/types";
import type { PreparedSearchRequest } from "@app/common/features/search/utils/stream-search";
import type { ReferencesByResultId } from "@app/common/features/cloud-functions/services/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { readEffect } from "../../core/utils/read-effect";
import {
  getContentEntityValue,
  collectSocialTarget,
} from "./search-result-entities";
import type { SearchExecutionResult } from "./types";

export function toReferencesByResultId(
  referencesByContentEntityId: SearchExecutionResult["referencesByContentEntityId"],
): ReferencesByResultId {
  return Object.fromEntries(
    Object.entries(referencesByContentEntityId).map(
      ([contentEntityId, references]) => [
        contentEntityId,
        {
          contentEntityIds: references.contentEntityIds,
          tagIds: references.tagIds,
        },
      ],
    ),
  );
}

/** Collects the social targets of the page and the read of their backlinks. */
export function prepareSocialBacklinks({
  deps,
  userId,
  includeSocialBacklinks,
  projection,
  results,
}: {
  deps: FunctionHandlerDeps;
  userId: string;
  includeSocialBacklinks: boolean;
  projection: PreparedSearchRequest["projection"];
  results: ContentEntity[];
}) {
  // Single-page searches can already have hydrated entities. Restrict
  // expansion to the visible page, including after reranking.
  const targets = new Map<string, string>();
  const pagedResults = results.map((entity) => {
    const contentId = getContentEntityValue(entity, "contentId");
    return collectSocialTarget(
      entity,
      targets,
      typeof contentId === "string" ? contentId : entity.id,
      entity.id,
    );
  });
  const loadBacklinks =
    includeSocialBacklinks && targets.size
      ? readEffect(() =>
          deps.storage.search.getSocialBacklinks(userId, targets, projection),
        )
      : Effect.succeed(undefined);
  return { pagedResults, loadBacklinks };
}

/** Adds the loaded backlinks to the references and entities of the page. */
export function mergeSocialBacklinks({
  related,
  referencedEntities,
  referencesByResultId,
}: {
  related: NonNullable<
    Effect.Success<ReturnType<typeof prepareSocialBacklinks>["loadBacklinks"]>
  >;
  referencedEntities: ContentEntity[];
  referencesByResultId: ReferencesByResultId;
}): void {
  const seen = new Set(referencedEntities.map((entity) => entity.id));
  for (const entity of related.referencedEntities) {
    if (!seen.has(entity.id)) referencedEntities.push(entity);
  }
  for (const [resultId, refs] of Object.entries(
    related.referencesByContentEntityId,
  )) {
    const previous = referencesByResultId[resultId];
    referencesByResultId[resultId] = {
      contentEntityIds: mergeContentEntityReferences(
        previous?.contentEntityIds.map((ref) =>
          typeof ref === "string" ? { id: ref } : ref,
        ),
        refs.contentEntityIds,
      ),
      tagIds: previous?.tagIds ?? [],
    };
  }
}
