import { Effect } from "effect";
import {
  collectViewExpressionTagIds,
  type ViewScopeV1,
} from "@app/common/features/views/types";
import { isSaveContentUrlInput } from "../../core/utils/is-save-content-url-input";
import { ContentEntityNotSavableError } from "./content-entity-not-savable-error";
import { getNonSelectorUnsavedReferences } from "./get-non-selector-unsaved-references";
import { normalizeAnnotationTagIds } from "./normalize-annotation-tag-ids";
import type { AccessCheck } from "./save-target-access";

export function assertNoteTagsAreAccessible({
  payload,
  deps,
  userId,
}: AccessCheck): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    if (isSaveContentUrlInput(payload)) return;
    const notes = [
      payload.data,
      ...getNonSelectorUnsavedReferences(payload).map(({ entity }) => entity),
    ];
    const ids = notes.flatMap((item) =>
      item.type === "annotation" ? normalizeAnnotationTagIds(item.tag_ids) : [],
    );
    if (payload.data.type === "annotation")
      ids.push(...normalizeAnnotationTagIds(payload.tag_ids));
    if (!ids.length) return;

    // Missing tags still follow the draft recovery path. Only an existing
    // tag belonging to another person needs a view grant.
    const { views } = deps.storage;
    if (!views) {
      return yield* Effect.fail(new Error("Views storage is not configured"));
    }
    const tags = yield* views.listTagEntities(ids);
    const shared = tags.filter((tag) => tag.user_id && tag.user_id !== userId);
    if (!shared.length) return;

    // Match memex_user_can_read_tag against the executable scope, including
    // tags contributed by a writer. Only the database can call it here.
    const owned = yield* views.listOwnedViews(userId);
    const granted = yield* views.listGrantedViewResources(userId);
    const scopes = [...owned, ...granted.map(({ view }) => view)].map(
      (view) => ({
        id: view.id,
        owner: view.user_id,
        tags: new Set(
          collectViewExpressionTagIds((view.scope as ViewScopeV1).expression),
        ),
      }),
    );
    for (const tag of shared) {
      const matching = scopes.filter((view) => view.tags.has(tag.id));
      if (matching.some((view) => view.owner === tag.user_id)) continue;
      const resources = yield* views.listSharedResourcesForViews(
        matching.map((view) => view.id),
      );
      const grants = yield* deps.storage.sharing.listActiveGrantsForResources(
        resources.map(({ id }) => id),
      );
      if (
        !grants.some(
          (grant) =>
            grant.role === "writer" && grant.grantee_user_id === tag.user_id,
        )
      ) {
        return yield* Effect.fail(new ContentEntityNotSavableError());
      }
    }
  });
}
