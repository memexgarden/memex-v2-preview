import { Effect } from "effect";
import type {
  ProviderOwnedChatSourcePreparationInput,
  ProviderOwnedChatSourcePreparationOutput,
} from "@app/common/features/ai-chat/types";
import type {
  SaveContentInput,
  SaveContentOutput,
  SaveContentUnsavedReference,
} from "@app/common/features/page-interactions/handlers/types";
import { readAccountAccessToken } from "@/features/core/utils/require-current-account";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { getContentIdForUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import {
  hasSocialPostVideoAwaitingTranscript,
  isSocialPostContentType,
  needsRequiredMediaEnrichment,
} from "@app/common/features/core/utils/content/required-media-ready";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import { getSelectedUnsavedReferences } from "./unsaved-references";
import { waitForContentEnrichment } from "./content-enrichment-wait";

interface PreparationContext {
  deps: Pick<BackgroundModuleDeps, "services" | "storage">;
  userId: string;
  onTranscribingPostVideo: () => void;
}

interface Preparation {
  rootIds: Set<string>;
  selectorIds: Set<string>;
  jobIds: Set<string>;
  /** The saved content of each client reference and of its local entity. */
  savedIds: Record<string, string>;
  sourcesByExternalId: Map<string, ContentEntity>;
}

type UnsavedEntity = NonNullable<SaveContentUnsavedReference["entity"]>;

const attempt = <A>(run: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

/** Saves for the account that sends the message, also when another one signs in. */
const saveForSender = (
  { deps: { services }, userId }: PreparationContext,
  input: SaveContentInput,
): Effect.Effect<SaveContentOutput, unknown> =>
  readAccountAccessToken(services.auth, userId).pipe(
    Effect.flatMap((accessToken) =>
      attempt(() =>
        services.cloudFunctions.callFunction("save-content-entity", input, {
          accessToken,
        }),
      ),
    ),
  );

/** Saves the unsaved references of a message and reads what the provider gets. */
export function prepareReferences(
  ctx: PreparationContext,
  input: ProviderOwnedChatSourcePreparationInput,
): Effect.Effect<ProviderOwnedChatSourcePreparationOutput, unknown> {
  const { cloudFunctions, logger } = ctx.deps.services;
  return Effect.gen(function* () {
    const startedAt = performance.now();
    const preparation: Preparation = {
      rootIds: new Set(
        input.selectedContentIds.map((id) => id.trim()).filter(Boolean),
      ),
      selectorIds: new Set(),
      jobIds: new Set(),
      savedIds: {},
      sourcesByExternalId: new Map(),
    };
    yield* Effect.forEach(
      new Set(input.sourceUrls ?? []),
      (url) => prepareUrl(ctx, preparation, url),
      { concurrency: "unbounded", discard: true },
    );
    const references = yield* Effect.try({
      try: () =>
        getSelectedUnsavedReferences({
          references: input.unsavedReferences,
          selectedClientReferenceIds: input.selectedUnsavedReferenceIds,
        }),
      catch: (error) => error,
    });
    // A selector needs the saved ID of its page, which comes before it.
    for (const reference of references) {
      if (reference.entity) {
        yield* prepareUnsavedReference(ctx, preparation, {
          ...reference,
          entity: reference.entity,
        });
      }
    }

    const contentEntityIds = [...preparation.rootIds];
    const context = contentEntityIds.length
      ? yield* attempt((signal) =>
          cloudFunctions.callFunction(
            "get-agent-reference-context",
            { contentIds: contentEntityIds },
            { signal },
          ),
        )
      : { sources: [], annotations: [], contentEntities: [] };
    logger.warn("[AskAI] reference_preparation_latency", {
      elapsedMs: Math.round(performance.now() - startedAt),
      sourceCount: contentEntityIds.length,
      newProcessingRequestCount: preparation.jobIds.size,
    });
    return {
      contentEntityIds,
      contentEntities: context.contentEntities,
      contentProcessingRequestIds: [...preparation.jobIds],
      hydratedReferenceIdMap: preparation.savedIds,
      selectorContentEntityIds: [...preparation.selectorIds],
      sources: context.sources,
      annotations: context.annotations,
    };
  });
}

function findInLibrary(
  { deps, userId }: PreparationContext,
  externalId: string,
) {
  return attempt(() =>
    deps.storage.pageInteractions.findContentInUserLibraryByExternalId(
      externalId,
      { user_id: userId, includeFullText: false },
    ),
  );
}

function prepareUrl(
  ctx: PreparationContext,
  preparation: Preparation,
  url: string,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const externalId = yield* Effect.try({
      try: () => getContentIdForUrl(url),
      catch: (error) => error,
    });
    let entity = yield* findInLibrary(ctx, externalId);
    if (!entity) {
      const result: SaveContentOutput = yield* saveForSender(ctx, {
        data: { url, external_id: externalId },
        waitForFetch: true,
        waitForRequiredMediaEnrichment: true,
        waitForIndexing: false,
      });
      entity = result.entity ?? result.entities?.[0];
      addJob(preparation, result);
    }
    if (!entity) {
      return yield* Effect.fail(
        new Error(
          `Failed to prepare referenced URL ${url} before starting the provider`,
        ),
      );
    }
    preparation.sourcesByExternalId.set(externalId, entity);
    preparation.rootIds.add(entity.id);
  });
}

function addJob({ jobIds }: Preparation, { jobId }: SaveContentOutput): void {
  if (jobId?.trim()) jobIds.add(jobId.trim());
}

function prepareUnsavedReference(
  ctx: PreparationContext,
  preparation: Preparation,
  reference: SaveContentUnsavedReference & { entity: UnsavedEntity },
): Effect.Effect<void, unknown> {
  const { savedIds } = preparation;
  return Effect.gen(function* () {
    const entity = JSON.parse(
      JSON.stringify(reference.entity),
    ) as UnsavedEntity & Record<string, unknown>;
    const targetId = entity.target_id;
    const savedTargetId =
      typeof targetId === "string" ? savedIds[targetId] : undefined;
    if (savedTargetId) entity.target_id = savedTargetId;

    const source = yield* findSavedSource(ctx, preparation, entity);
    const savedEntity = source
      ? source
      : yield* saveReference(ctx, preparation, { ...reference, entity });
    if (source && hasSocialPostVideoAwaitingTranscript(source)) {
      ctx.onTranscribingPostVideo();
    }

    const isSelector = reference.entity.type === "selector";
    if (isSelector) preparation.selectorIds.add(savedEntity.id);
    const rootId = (isSelector && savedTargetId) || savedEntity.id;
    savedIds[reference.clientReferenceId] = rootId;
    if (typeof reference.entity.id === "string") {
      savedIds[reference.entity.id] = rootId;
    }
    preparation.rootIds.add(rootId);
  });
}

function findSavedSource(
  ctx: PreparationContext,
  { sourcesByExternalId }: Preparation,
  entity: UnsavedEntity & Record<string, unknown>,
): Effect.Effect<ContentEntity | null | undefined, unknown> {
  const externalId = entity.external_id;
  if (entity.type === "selector" || typeof externalId !== "string") {
    return Effect.succeed(undefined);
  }
  const source = sourcesByExternalId.get(externalId);
  return source || entity.type !== "twitter"
    ? Effect.succeed(source)
    : findInLibrary(ctx, externalId);
}

function saveReference(
  ctx: PreparationContext,
  preparation: Preparation,
  reference: SaveContentUnsavedReference & { entity: UnsavedEntity },
): Effect.Effect<ContentEntity, unknown> {
  const { entity, pdfSource, pdfSourceStorage } = reference;
  // The save of a social post returns after its fetch, so the sidebar can
  // show the video transcription step during the wait for the job.
  const isSocialPost = isSocialPostContentType(entity.type);
  return Effect.gen(function* () {
    const result: SaveContentOutput = yield* saveForSender(ctx, {
      data: entity,
      ...(pdfSource ? { pdfSource } : {}),
      ...(pdfSourceStorage ? { pdfSourceStorage } : {}),
      waitForFetch: true,
      ...(isSocialPost ? {} : { waitForRequiredMediaEnrichment: true }),
      waitForIndexing: false,
    });
    const savedEntity = result.entity ?? result.entities?.[0];
    if (!savedEntity) {
      return yield* Effect.fail(
        new Error(
          `Failed to save referenced ${entity.type} before starting the provider`,
        ),
      );
    }
    const jobId = result.jobId?.trim();
    if (
      isSocialPost &&
      jobId &&
      needsRequiredMediaEnrichment(savedEntity, {
        allowUnavailableTranscripts: false,
      })
    ) {
      if (hasSocialPostVideoAwaitingTranscript(savedEntity)) {
        ctx.onTranscribingPostVideo();
      }
      yield* waitForContentEnrichment(ctx.deps, jobId);
    }
    addJob(preparation, result);
    return savedEntity;
  });
}
