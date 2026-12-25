import { Effect } from "effect";
import { getContentEntityTagIds } from "./get-content-entity-tag-ids";
import { hasRequestedSaveTags } from "./has-requested-save-tags";
import { mergeTagEntitiesById } from "./merge-tag-entities-by-id";
import type {
  FunctionHandlerDeps,
  SavedContentEntity,
  TagEntity,
} from "./save-content-entity-shared";
import type { SaveContentInputInternal } from "../logic/types";

/** Applies the requested tags again and adds them to the entity of the reply. */
export function ensureRequestedSaveTags(params: {
  payload: SaveContentInputInternal;
  contentEntityId: string;
  entity: SavedContentEntity;
  appliedRequestedTags: TagEntity[];
  authUserId: string;
  deps: Pick<FunctionHandlerDeps, "pageInteractionsRuntimeWorkflow">;
}): Effect.Effect<{ entity: SavedContentEntity; tags: TagEntity[] }, unknown> {
  return Effect.gen(function* () {
    const {
      payload,
      contentEntityId,
      entity,
      appliedRequestedTags,
      authUserId,
      deps,
    } = params;
    const unchanged = { entity, tags: appliedRequestedTags };
    if (
      payload.skipUserLibrary ||
      !hasRequestedSaveTags(payload) ||
      !authUserId
    ) {
      return unchanged;
    }

    const ensuredTags =
      yield* deps.pageInteractionsRuntimeWorkflow.preparation.applyRequestedSaveTagsToContentEntity(
        {
          userId: authUserId,
          contentEntityId,
          payload,
        },
      );
    if (ensuredTags.length === 0) {
      return unchanged;
    }

    return {
      entity: {
        ...entity,
        tag_ids: [
          ...new Set([
            ...getContentEntityTagIds(entity),
            ...ensuredTags.map((tag) => tag.id),
          ]),
        ],
      },
      tags: mergeTagEntitiesById([...appliedRequestedTags, ...ensuredTags]),
    };
  });
}
