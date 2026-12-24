import { Effect } from "effect";
import { ActionInputError } from "./action-input-error";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt, attemptSync } from "../../core/utils/attempt";
import type { EnsureTagOnContentsResult } from "../types";

export function ensureTagOnContents(params: {
  contentIds: string[];
  tagName: string;
  deps: FunctionHandlerDeps;
}): Effect.Effect<EnsureTagOnContentsResult, unknown> {
  return Effect.gen(function* () {
    const { deps, tagName } = params;
    const contentIds = [...new Set(params.contentIds.filter(Boolean))];
    const { userId } = deps;
    if (!userId) {
      return yield* Effect.fail(new Error("Authentication required"));
    }
    if (!contentIds.length) {
      return yield* Effect.fail(
        new ActionInputError("At least one content ID is required"),
      );
    }

    const contents = yield* attempt(() =>
      deps.storage.pageInteractions.getContentEntitiesByIds(contentIds, {
        user_id: userId,
      }),
    );
    const foundContentIds = new Set(contents.map((content) => content.id));
    const missingContentIds = contentIds.filter(
      (contentId) => !foundContentIds.has(contentId),
    );
    if (missingContentIds.length) {
      return yield* Effect.fail(
        new ActionInputError(
          `Content entities not found: ${missingContentIds.join(", ")}`,
        ),
      );
    }

    const existingTags = yield* attempt(() =>
      deps.storage.pageInteractions.findOrdinaryTagsByNames(userId, [tagName]),
    );
    const tagExisted = existingTags.size > 0;

    const [tag] = yield* attempt(() =>
      deps.pageInteractionsRuntimeWorkflow.resolveRequestedSaveTags({
        userId,
        payload: { tags: [tagName] },
      }),
    );
    if (!tag) {
      return yield* Effect.fail(new ActionInputError("Tag name is required"));
    }

    const alreadyAttachedContentIds = contents
      .filter((content) => content.tag_ids?.includes(tag.id))
      .map((content) => content.id);
    const alreadyAttachedContentIdSet = new Set(alreadyAttachedContentIds);
    const newlyAttachedContentIds = contentIds.filter(
      (contentId) => !alreadyAttachedContentIdSet.has(contentId),
    );

    const taggedContents = yield* Effect.forEach(
      contentIds,
      (contentId) =>
        attempt(() =>
          deps.storage.pageInteractions.addTagToContentEntity(
            contentId,
            tag.id,
            {
              user_id: userId,
            },
          ),
        ),
      { concurrency: "unbounded" },
    );
    const missingVerification = taggedContents
      .filter((content) => !content?.tag_ids?.includes(tag.id))
      .map((content) => content?.id)
      .filter((contentId): contentId is string => Boolean(contentId));
    if (missingVerification.length) {
      return yield* Effect.fail(
        new Error(
          `Tag ${tag.id} was not attached to content entities: ${missingVerification.join(", ")}`,
        ),
      );
    }

    const tagIdsByContentId = yield* attemptSync(() =>
      Object.fromEntries(
        taggedContents.map((content) => [content!.id, content!.tag_ids ?? []]),
      ),
    );

    const tagCreated = !tagExisted;
    const changed = tagCreated || newlyAttachedContentIds.length > 0;
    const outcome = tagCreated
      ? "created_and_attached"
      : newlyAttachedContentIds.length > 0
        ? "attached_existing_tag"
        : "already_satisfied";

    return {
      operation: "ensure_flat_tag_membership",
      status: "completed",
      outcome,
      changed,
      contentIds,
      tag: {
        id: tag.id,
        name: tag.name,
        created: tagCreated,
        kind: "ordinary_flat_tag",
      },
      membership: {
        newlyAttachedContentIds,
        alreadyAttachedContentIds,
      },
      verifiedPostcondition: {
        type: "flat_tag_attached_to_all",
        verified: true,
        hierarchyChanged: false,
      },
      verification: {
        tagAttached: true,
        tagIdsByContentId,
      },
      steps: ["resolved_tag", "attached_tag", "verified_tag_membership"],
    };
  });
}
