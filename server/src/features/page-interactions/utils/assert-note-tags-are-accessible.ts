import { Effect } from "effect";
import {
  collectViewExpressionTagIds,
  type ViewScopeV1,
} from "@app/common/features/views/types";
import { isSaveContentUrlInput } from "../../core/utils/is-save-content-url-input";
import type { SharingStorageInterface } from "../../sharing/storage/types";
import type { ViewsStorageInterface } from "../../views/storage/types";
import { ContentEntityNotSavableError } from "./content-entity-not-savable-error";
import { getNonSelectorUnsavedReferences } from "./get-non-selector-unsaved-references";
import { normalizeAnnotationTagIds } from "./normalize-annotation-tag-ids";
import { isUuidString } from "./save-content-entity-shared";
import type { AccessCheck } from "./save-target-access";

export function assertNoteTagsAreAccessible({
  payload,
  views,
  sharing,
  userId,
}: Pick<AccessCheck, "payload" | "userId"> & {
  views?: Pick<
    ViewsStorageInterface,
    "listTagEntities" | "listAccessibleViewScopes"
  >;
  sharing: Pick<SharingStorageInterface, "hasWriterGrantForViews">;
}): Effect.Effect<void, unknown> {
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
    if (!ids.every(isUuidString))
      return yield* Effect.fail(new ContentEntityNotSavableError());

    // Missing tags still follow the draft recovery path. Only an existing
    // tag belonging to another person needs a view grant.
    if (!views) {
      return yield* Effect.fail(new Error("Views storage is not configured"));
    }
    const tags = yield* views.listTagEntities(ids);
    const shared = tags.filter((tag) => tag.user_id && tag.user_id !== userId);
    if (!shared.length) return;

    const accessible = yield* views.listAccessibleViewScopes(userId);
    const scopes = accessible.map((view) => ({
      id: view.id,
      owner: view.user_id,
      tags: new Set(
        collectViewExpressionTagIds((view.scope as ViewScopeV1).expression),
      ),
    }));
    for (const tag of shared) {
      const matching = scopes.filter((view) => view.tags.has(tag.id));
      if (matching.some((view) => view.owner === tag.user_id)) continue;
      if (
        !tag.user_id ||
        !(yield* sharing.hasWriterGrantForViews({
          userId: tag.user_id,
          viewIds: matching.map((view) => view.id),
        }))
      ) {
        return yield* Effect.fail(new ContentEntityNotSavableError());
      }
    }
  });
}
