import { Effect } from "effect";
import {
  type ContentBodyHydrationOptions,
  isContentBodyRef,
} from "@app/common/features/content-bodies/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { normalizeWebContentEntities } from "@app/common/features/core/utils/content/normalize-web-content-entity";
import type { BackendStorageModules } from "../types";

// Loads the requested stored bodies into entities read through page
// interactions storage. Web entities then get `full_text` derived from the
// loaded HTML, as the storage read derived it while HTML was inline; their
// `html` stays only with `keepHtml`.
export function hydrateContentEntityBodiesEffect<
  T extends ContentEntity,
>(params: {
  contentBodies: BackendStorageModules["contentBodies"];
  entities: T[];
  bodies: ContentBodyHydrationOptions;
  keepHtml?: boolean;
}): Effect.Effect<T[], unknown> {
  return Effect.gen(function* () {
    const hydrated = yield* params.contentBodies.hydrateManyBodies(
      params.entities as Array<T & Record<string, unknown>>,
      params.bodies,
    );
    if (!params.bodies.html) return hydrated;
    return yield* Effect.try({
      try: () =>
        normalizeWebContentEntities(hydrated, {
          includeHtml: params.keepHtml,
        }),
      catch: (cause) => cause,
    });
  });
}

function hasUnloadedTranscript(entity: object): boolean {
  const media = (entity as { media?: unknown }).media;
  return (
    Array.isArray(media) &&
    media.some((entry: unknown) => {
      if (typeof entry !== "object" || entry === null) return false;
      const { transcript, transcript_ref } = entry as Record<string, unknown>;
      return (
        isContentBodyRef(transcript_ref) &&
        (typeof transcript !== "object" || transcript === null)
      );
    })
  );
}

// Loads the stored media transcripts of an entity built from a stored row.
// An entity whose transcripts are loaded already, or that has none stored,
// comes back as it is.
export function hydrateUnloadedTranscripts<T extends object>(
  contentBodies: BackendStorageModules["contentBodies"],
  entity: T,
): Effect.Effect<T, unknown> {
  return hasUnloadedTranscript(entity)
    ? contentBodies.hydrateBodiesEffect(entity, { transcripts: true })
    : Effect.succeed(entity);
}
