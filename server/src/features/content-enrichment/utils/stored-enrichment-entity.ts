import { Effect } from "effect";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt } from "../../core/utils/attempt";

const ENRICHMENT_DONE_STATUS = "enrichment-done";

const CONTENT_ENTITY_VISIBILITY_RETRY_ATTEMPTS = 10;

function toMetadataObject(metadata: unknown): Record<string, unknown> {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return {};
  }

  return metadata as Record<string, unknown>;
}

/**
 * Reads until an answer is there. An enrichment that starts with the insert
 * can be faster than the commit of the row.
 */
function readUntilVisible<A>(
  read: () => Promise<A | null>,
): Effect.Effect<A | null, unknown> {
  return Effect.gen(function* () {
    for (
      let tries = 1;
      tries <= CONTENT_ENTITY_VISIBILITY_RETRY_ATTEMPTS;
      tries += 1
    ) {
      const answer = yield* attempt(read);
      if (answer !== null) return answer;
      yield* Effect.sleep(100 * tries);
    }
    return null;
  });
}

export function loadContentEntityForEnrichmentOutput(params: {
  deps: Pick<FunctionHandlerDeps, "storage">;
  entityId: string;
}): Effect.Effect<ContentEntity | null, unknown> {
  return readUntilVisible(async () => {
    const data = await params.deps.storage.contentEnrichment.getContentEntity(
      params.entityId,
    );
    if (!data?.id || typeof data.type !== "string") return null;
    return {
      ...toMetadataObject(data.metadata),
      status: data.lifecycle_status ?? undefined,
      id: data.id,
      type: data.type,
    } as ContentEntity & { status?: string };
  });
}

export function waitForContentEntityVisibility(params: {
  deps: Pick<FunctionHandlerDeps, "storage">;
  entityId: string;
}): Effect.Effect<boolean, unknown> {
  const { contentEnrichment } = params.deps.storage;
  return readUntilVisible(async () =>
    (await contentEnrichment.hasContentEntity(params.entityId)) ? true : null,
  ).pipe(Effect.map((visible) => visible === true));
}

function setEnrichmentDone(params: {
  deps: Pick<FunctionHandlerDeps, "storage">;
  entityId: string;
}): Effect.Effect<void, unknown> {
  return attempt(() =>
    params.deps.storage.pageInteractions.setContentEntityMetadataStatus({
      contentEntityId: params.entityId,
      status: ENRICHMENT_DONE_STATUS,
    }),
  );
}

/** Returns false when the inserted entity never became visible. */
export function markContentEntityEnrichmentDoneOnInsertBootstrap(params: {
  deps: Pick<FunctionHandlerDeps, "storage">;
  entityId: string;
}): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
    const isVisible = yield* waitForContentEntityVisibility(params);
    if (isVisible) yield* setEnrichmentDone(params);
    return isVisible;
  });
}

export function markContentEntityEnrichmentDone(params: {
  deps: Pick<FunctionHandlerDeps, "storage">;
  entityId: string;
}): Effect.Effect<void, unknown> {
  return setEnrichmentDone(params).pipe(
    Effect.catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      return message.includes("Content entity not found")
        ? Effect.void
        : Effect.fail(error);
    }),
  );
}
