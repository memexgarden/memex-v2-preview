import { Effect } from "effect";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { hydrateContentEntityBodiesEffect } from "../../core/utils/hydrate-content-entity-bodies";

/**
 * Search payloads carry no transcripts. The full response mode adds the
 * stored top-level and media transcripts of the page's results.
 */
export function attachStoredTranscripts<T extends ContentEntity>(params: {
  deps: FunctionHandlerDeps;
  userId: string;
  results: T[];
}): Effect.Effect<T[], unknown> {
  const { contentBodies, pageInteractions } = params.deps.storage;
  return Effect.gen(function* () {
    if (params.results.length === 0) {
      return params.results;
    }
    const entities = yield* Effect.tryPromise({
      try: () =>
        pageInteractions.getDirectContentEntitiesByIds(
          params.results.map((result) => result.id),
          { user_id: params.userId },
        ),
      catch: (error) => error,
    });
    const storedEntities = yield* hydrateContentEntityBodiesEffect({
      contentBodies,
      entities,
      bodies: { transcripts: true },
    });
    const storedEntitiesById = new Map(
      storedEntities.map((entity) => [
        entity.id,
        entity as unknown as Record<string, unknown>,
      ]),
    );

    return params.results.map((result) => {
      const stored = storedEntitiesById.get(result.id);
      if (stored == null) {
        return result;
      }
      const merged: Record<string, unknown> = {
        ...(result as unknown as Record<string, unknown>),
      };
      if (stored.transcript != null) {
        merged.transcript = stored.transcript;
      }
      const storedMedia = Array.isArray(stored.media) ? stored.media : null;
      const resultMedia = Array.isArray(merged.media) ? merged.media : null;
      // The search payload keeps the stored media order and count.
      if (
        storedMedia != null &&
        resultMedia != null &&
        storedMedia.length === resultMedia.length
      ) {
        merged.media = resultMedia.map((entry: unknown, index) => {
          const storedEntry: unknown = storedMedia[index];
          if (
            typeof entry !== "object" ||
            entry == null ||
            typeof storedEntry !== "object" ||
            storedEntry == null ||
            !("transcript" in storedEntry) ||
            storedEntry.transcript == null
          ) {
            return entry;
          }
          return { ...entry, transcript: storedEntry.transcript };
        });
      }
      return merged as unknown as T;
    });
  });
}
