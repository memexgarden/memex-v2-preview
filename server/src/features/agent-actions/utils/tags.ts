import { Effect } from "effect";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";

export function listAvailableTags(
  input: Record<string, unknown>,
  deps: FunctionHandlerDeps,
): Effect.Effect<{ tags: TagEntity[]; tagNames: string[] }, unknown> {
  return Effect.gen(function* () {
    const { userId } = deps;
    if (!userId) {
      return yield* Effect.fail(new Error("User ID is required"));
    }

    const query =
      typeof input.query === "string"
        ? input.query.trim().toLocaleLowerCase()
        : "";
    const limit =
      typeof input.limit === "number" && Number.isFinite(input.limit)
        ? Math.max(1, Math.min(Math.trunc(input.limit), 100))
        : undefined;
    const availableTags = yield* Effect.tryPromise({
      try: () =>
        deps.storage.pageInteractions.getAllTagEntities({ user_id: userId }),
      catch: (error) => error,
    });
    const { views } = deps.storage;
    const aiFilterTagIds = views
      ? yield* Effect.tryPromise({
          try: () => views.listAiFilterTagIds(userId),
          catch: (error) => error,
        })
      : new Set<string>();
    const dedupedTags = new Map<string, (typeof availableTags)[number]>();

    for (const tag of availableTags) {
      if (aiFilterTagIds.has(tag.id)) {
        continue;
      }
      const normalizedName = tag.name?.trim();
      if (!normalizedName) {
        continue;
      }

      const lookupKey = normalizedName.toLocaleLowerCase();
      if (query && !lookupKey.includes(query)) {
        continue;
      }
      if (!dedupedTags.has(lookupKey)) {
        dedupedTags.set(lookupKey, { ...tag, name: normalizedName });
      }
    }

    const tags = Array.from(dedupedTags.values()).sort((left, right) =>
      left.name.localeCompare(right.name, undefined, {
        sensitivity: "base",
      }),
    );
    const limitedTags = limit === undefined ? tags : tags.slice(0, limit);

    return {
      tags: limitedTags,
      tagNames: limitedTags.map((tag) => tag.name),
    };
  });
}
