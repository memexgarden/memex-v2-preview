import { Effect } from "effect";
import { attempt, attemptWrite } from "../../core/utils/attempt";
import { Logic } from "@app/common/features/core/logic/logic";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import {
  generateUUID,
  type TagEntity,
} from "../utils/save-content-entity-shared";
import { sanitizeTagIds } from "../utils/sanitize-tag-ids";
import { sanitizeTagNames } from "../utils/sanitize-tag-names";
import type { SaveContentInputInternal } from "./types";

type SaveTagsLogicDeps = {
  storage: Pick<FunctionHandlerDeps["storage"], "pageInteractions">;
};

export class SaveTagsLogic extends Logic<
  SaveTagsLogicDeps,
  Record<string, never>
> {
  constructor(deps: SaveTagsLogicDeps) {
    super({ deps, initialState: {} });
  }

  resolveRequestedSaveTags(params: {
    userId: string;
    payload: Pick<SaveContentInputInternal, "tags" | "tag_ids">;
  }): Effect.Effect<TagEntity[], unknown> {
    const { userId, payload } = params;
    return Effect.gen({ self: this }, function* () {
      // The read comes first, so its failure leaves no new tag behind.
      const idTags = yield* this.resolveTagIdsForUser(
        userId,
        sanitizeTagIds(payload.tag_ids),
      );
      const namedTags = yield* this.resolveTagsForUser(
        userId,
        sanitizeTagNames(payload.tags),
      );
      return [
        ...new Map(
          [...namedTags, ...idTags].map((tag) => [tag.id, tag]),
        ).values(),
      ];
    });
  }

  private resolveTagsForUser(
    userId: string,
    tagNames: string[],
  ): Effect.Effect<TagEntity[], unknown> {
    return Effect.gen({ self: this }, function* () {
      if (tagNames.length === 0) {
        return [];
      }

      const existingByLookupKey = yield* attempt(() =>
        this.deps.storage.pageInteractions.findOrdinaryTagsByNames(
          userId,
          tagNames,
        ),
      );

      const now = Date.now();
      for (const tagName of tagNames) {
        const lookupKey = tagName.toLowerCase();
        if (existingByLookupKey.has(lookupKey)) {
          continue;
        }

        const tag: TagEntity = {
          id: generateUUID(),
          name: tagName,
          created_at: now,
          updated_at: now,
        };
        const { id } = yield* attemptWrite(() =>
          this.deps.storage.pageInteractions.createTagEntity(tag, userId),
        );

        const resolvedTag =
          id === tag.id
            ? tag
            : (yield* attempt(() =>
                this.deps.storage.pageInteractions.getTagEntities([id], {
                  user_id: userId,
                }),
              ))[0];

        if (!resolvedTag) {
          return yield* Effect.fail(
            new Error(`Failed to resolve tag "${tagName}" for user`),
          );
        }

        existingByLookupKey.set(lookupKey, resolvedTag);
      }

      return tagNames
        .map((tagName) => {
          const lookupKey = tagName.toLowerCase();
          return existingByLookupKey.get(lookupKey);
        })
        .filter((tag): tag is TagEntity => Boolean(tag));
    });
  }

  private resolveTagIdsForUser(
    userId: string,
    tagIds: string[],
  ): Effect.Effect<TagEntity[], unknown> {
    if (tagIds.length === 0) {
      return Effect.succeed([]);
    }

    return attempt(() =>
      this.deps.storage.pageInteractions.getTagEntities(tagIds, {
        user_id: userId,
      }),
    );
  }
}
