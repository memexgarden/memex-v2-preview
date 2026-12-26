import { Effect } from "effect";
import type { MemexActionId } from "@app/common/features/agent-actions/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt, attemptSync } from "../../core/utils/attempt";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";
import { ActionInputError } from "./action-input-error";
import {
  getOptionalString,
  getRequiredString,
  invoke,
  requireUserId,
} from "./action-input";
import { ensureTagInFolder } from "./ensure-tag-in-folder";
import { ensureTagOnContents } from "./ensure-tag-on-contents";
import { listAvailableTags } from "./tags";

function removeTagFromContents({
  input,
  deps,
}: {
  input: Record<string, unknown>;
  deps: FunctionHandlerDeps;
}): Effect.Effect<unknown, unknown> {
  return Effect.gen(function* () {
    const contentIds = Array.isArray(input.contentIds)
      ? input.contentIds.filter((id): id is string => typeof id === "string")
      : [];
    if (contentIds.length === 0) {
      return yield* Effect.fail(
        new ActionInputError("contentIds must contain at least one ID"),
      );
    }
    let tagId = yield* attemptSync(() =>
      getOptionalString(input.tagId, "tagId"),
    );
    if (!tagId) {
      const tagName = yield* attemptSync(() =>
        getRequiredString(input.tagName, "tagName"),
      );
      const { tags } = yield* listAvailableTags({ query: tagName }, deps);
      tagId = tags.find(
        (tag) =>
          tag.name.localeCompare(tagName, undefined, {
            sensitivity: "base",
          }) === 0,
      )?.id;
      if (!tagId) {
        return yield* Effect.fail(
          new ActionInputError(`Tag not found: ${tagName}`),
        );
      }
    }
    const removedTagId = tagId;
    const contents = yield* Effect.forEach(
      contentIds,
      (contentId) =>
        attempt(() =>
          deps.storage.pageInteractions.removeTagFromContentEntity(
            contentId,
            removedTagId,
            { user_id: requireUserId(deps) },
          ),
        ),
      { concurrency: "unbounded" },
    );
    return { tagId, contentIds, contents };
  });
}

function enqueueAutoTagBackfill({
  input,
  deps,
}: {
  input: Record<string, unknown>;
  deps: FunctionHandlerDeps;
}): Effect.Effect<unknown, unknown> {
  return Effect.gen(function* () {
    const userId = yield* attemptSync(() => requireUserId(deps));
    const viewId = yield* attemptSync(() =>
      getRequiredString(input.viewId, "viewId"),
    );
    const { views } = deps.storage;
    if (!views) {
      return yield* Effect.fail(new Error("Views storage is not configured"));
    }
    const ruleIds = yield* attempt(() =>
      views.listOwnedAiFilterRuleIds({ userId, viewId }),
    );
    const backfills = yield* Effect.forEach(
      ruleIds,
      (ruleId) =>
        invoke({
          deps,
          name: "enqueue-auto-tagging-backfill",
          input: {
            rule_id: ruleId,
            target: { type: "view", view_id: viewId },
          },
        }),
      { concurrency: "unbounded" },
    );
    return { success: true, viewId, backfills };
  });
}

/** The answer is the same for a missing tag and for a tag of another person. */
function assertOwnTag({
  tagId,
  deps,
}: {
  tagId: string;
  deps: FunctionHandlerDeps;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const ownerUserId = yield* attemptSync(() => requireUserId(deps));
    const ownTags = isUuidString(tagId)
      ? yield* deps.storage.sharing.getOwnerTagEntitiesByIds({
          ownerUserId,
          tagIds: [tagId],
        })
      : [];
    if (ownTags.length === 0) {
      return yield* Effect.fail(new ActionInputError("Tag not found"));
    }
  });
}

/** The tag and view actions of executeActionWorkflow; it returns their output. */
export function executeTagAndViewAction({
  actionId,
  input,
  deps,
}: {
  actionId: MemexActionId;
  input: Record<string, unknown>;
  deps: FunctionHandlerDeps;
}): Effect.Effect<unknown, unknown> {
  switch (actionId) {
    case "tags.create":
      return attemptSync(() => requireUserId(deps)).pipe(
        Effect.flatMap((userId) =>
          deps.storage.pageInteractions.createTagEntity(
            {
              // A stored tag with this ID would go to the caller, so the caller
              // does not choose it.
              id: crypto.randomUUID(),
              name: typeof input.name === "string" ? input.name : "",
              created_at: Date.now(),
              updated_at: Date.now(),
            },
            userId,
          ),
        ),
      );
    case "tags.update": {
      const tagId = typeof input.tagId === "string" ? input.tagId : "";
      return assertOwnTag({ tagId, deps }).pipe(
        Effect.andThen(
          attempt(() =>
            deps.storage.pageInteractions.updateTagEntity(
              tagId,
              input.updates && typeof input.updates === "object"
                ? (input.updates as never)
                : input,
              requireUserId(deps),
            ),
          ),
        ),
        Effect.as({ id: tagId }),
      );
    }
    case "tags.delete": {
      const tagId = typeof input.tagId === "string" ? input.tagId : "";
      return assertOwnTag({ tagId, deps }).pipe(
        Effect.andThen(
          attempt(() =>
            deps.storage.pageInteractions.deleteTagEntity(
              tagId,
              requireUserId(deps),
            ),
          ),
        ),
        Effect.as({ id: tagId, deleted: true }),
      );
    }
    case "tags.ensure_on_contents":
      return ensureTagOnContents({
        contentIds: Array.isArray(input.contentIds)
          ? input.contentIds.filter(
              (contentId): contentId is string => typeof contentId === "string",
            )
          : [],
        tagName: typeof input.tagName === "string" ? input.tagName : "",
        deps,
      });
    case "tags.ensure_in_folder":
      return ensureTagInFolder({
        tagName: typeof input.tagName === "string" ? input.tagName : "",
        folderName:
          typeof input.folderName === "string" ? input.folderName : "",
        deps,
      });
    case "tags.remove_from_contents":
      return removeTagFromContents({ input, deps });
    case "views.create":
      return invoke({ deps, name: "create-view", input });
    case "views.update":
      return invoke({ deps, name: "update-view", input });
    case "views.delete":
      return invoke({ deps, name: "delete-view", input });
    case "sharing.join_view":
      return invoke({ deps, name: "join-view", input });
    case "views.enqueue_auto_tag_backfill":
      return enqueueAutoTagBackfill({ input, deps });
    case "sharing.share_view":
      return invoke({ deps, name: "share-view", input });
    case "sharing.unshare_view":
      return invoke({ deps, name: "delete-shared-view-link", input });
    default:
      return Effect.fail(
        new Error(
          `Action ${actionId} is not executable in the hosted backend target`,
        ),
      );
  }
}
