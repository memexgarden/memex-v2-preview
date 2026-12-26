import { Effect } from "effect";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import {
  getOrdinaryTagLookupKey,
  mapTagRowToEntity,
} from "@app/common/features/core/utils/content/tag-row-mapping";
import type { BackendDatabaseClient } from "../../core/database/database";
import {
  READ_PAGE_SIZE,
  readAllRowsEffect,
} from "../../core/storage/backend-read-query";
import { attemptWrite } from "../../core/utils/attempt";
import type { CommonPageLookups } from "./types";

/** The tags that the person made by name, keyed by their lookup key. */
export function findOrdinaryTagsByNames(
  db: BackendDatabaseClient,
  userId: string,
  names: string[],
): Effect.Effect<Map<string, TagEntity>, unknown> {
  return Effect.gen(function* () {
    const lookupKeys = new Set(
      names.map(getOrdinaryTagLookupKey).filter(Boolean),
    );
    const tags = new Map<string, TagEntity>();
    if (lookupKeys.size === 0) return tags;

    const rows = yield* readAllRowsEffect(({ afterId, signal }) =>
      db
        .from("user_tags")
        .select("*")
        .eq("user_id", userId)
        .eq("type", "tag")
        .is("special_type", null)
        .is("tag_type", null)
        .gt("id", afterId)
        .order("id")
        .limit(READ_PAGE_SIZE)
        .abortSignal(signal),
    );
    for (const row of rows) {
      const lookupKey = getOrdinaryTagLookupKey(row.name);
      if (lookupKeys.has(lookupKey) && !tags.has(lookupKey)) {
        tags.set(lookupKey, mapTagRowToEntity(row));
      }
    }
    return tags;
  });
}

/** Returns the ID of the tag that already has this name, if there is one. */
export function createTagEntity(
  deps: {
    db: BackendDatabaseClient;
    common: Pick<CommonPageLookups, "createTagEntity">;
  },
  tag: TagEntity,
  userId: string,
): Effect.Effect<{ id: string }, unknown> {
  return Effect.gen(function* () {
    if (tag.special_type == null && tag.tag_type == null) {
      // The common Storage looks at the first 1,000 tags only.
      const found = yield* findOrdinaryTagsByNames(deps.db, userId, [tag.name]);
      const [existing] = found.values();
      if (existing) return { id: existing.id };
    }
    return yield* attemptWrite(() => deps.common.createTagEntity(tag, userId));
  });
}
