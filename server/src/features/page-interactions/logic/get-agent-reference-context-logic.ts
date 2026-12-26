import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { extractTextFromTiptapJSON } from "@app/common/features/annotations/types";
import type {
  AgentSource,
  AgentSourceAnnotation,
  GetAgentReferenceContextInput,
  GetAgentReferenceContextOutput,
} from "@app/common/features/page-interactions/handlers/types";
import type {
  AnnotationEntity,
  ContentEntity,
  ContentReferences,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import type { JSONContent } from "@app/common/features/core/types/tiptap-json-content";
import {
  getContentEntityUrl,
  getReferencedContentEntityUrl,
} from "@app/common/features/core/utils/content/content-entity-utils";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import { finishAfterStop } from "../../core/utils/stop-within";
import { getContentEntitiesEffect } from "../utils/get-content-entities";
import { NoReadableContentError } from "../../core/errors/no-readable-content-error";
import { ensureContentEntityRequiredEnrichment } from "../utils/ensure-content-entity-required-enrichment";
import { needsRequiredMediaEnrichment } from "@app/common/features/core/utils/content/required-media-ready";
import {
  SEARCH_CHUNK_STRATEGY_KEY,
  SEARCH_CHUNK_STRATEGY_VERSION,
} from "~/features/search/types";

function uniqueContentIds(contentIds: string[]): string[] {
  return [
    ...new Set(
      contentIds
        .map((contentId) => contentId.trim())
        .filter((contentId) => contentId.length > 0),
    ),
  ];
}

function getSourceTitle(entity: ContentEntity): string {
  const record = entity as unknown as Record<string, unknown>;
  for (const key of ["title", "source_title", "author_name", "author_handle"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }
  return `${entity.type} ${entity.id}`;
}

function getEntityText(entity: ContentEntity): string | undefined {
  const record = entity as unknown as Record<string, unknown>;
  for (const key of ["text", "quote", "description"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }
  return undefined;
}

function getAnnotationText(
  annotation: AnnotationEntity,
  references: ContentReferences,
): string | undefined {
  const annotationText =
    typeof annotation.text === "string" && annotation.text.trim()
      ? annotation.text.trim()
      : annotation.content
        ? extractTextFromTiptapJSON({
            content: annotation.content as JSONContent,
          }).trim()
        : "";
  const entitiesById = new Map(
    references.contentEntities.map((entity) => [entity.id, entity]),
  );
  const selectorTexts = (
    references.referencesByContentEntityId?.[annotation.id]?.contentEntityIds ??
    []
  ).flatMap((reference) => {
    const entity = entitiesById.get(reference.id);
    if (!entity || entity.type !== "selector") {
      return [];
    }
    const text = getEntityText(entity);
    return text ? [text] : [];
  });

  const parts = [
    ...new Set([annotationText, ...selectorTexts].filter(Boolean)),
  ];
  return parts.length > 0 ? parts.join("\n\n") : undefined;
}

async function getUserAnnotations(params: {
  contentEntityId: string;
  userId: string;
  deps: FunctionHandlerDeps;
}): Promise<{
  annotations: AgentSourceAnnotation[];
  contentEntities: ContentEntity[];
}> {
  const references =
    await params.deps.storage.pageInteractions.getPageAnnotationsForServiceUser(
      params.userId,
      params.contentEntityId,
      { includeRelationships: true, selectorScope: "page" },
    );
  const annotations = references.contentEntities.flatMap((entity) => {
    if (entity.type !== "annotation" || entity.user_id !== params.userId) {
      return [];
    }
    const text = getAnnotationText(entity, references);
    return text
      ? [
          {
            contentEntityId: entity.id,
            sourceContentEntityId: params.contentEntityId,
            text,
          },
        ]
      : [];
  });
  const includedIds = new Set(
    annotations.map((annotation) => annotation.contentEntityId),
  );
  for (const annotation of annotations) {
    for (const reference of references.referencesByContentEntityId?.[
      annotation.contentEntityId
    ]?.contentEntityIds ?? []) {
      includedIds.add(reference.id);
    }
  }

  return {
    annotations,
    contentEntities: references.contentEntities.filter((entity) =>
      includedIds.has(entity.id),
    ),
  };
}

async function getStoredSourceChunks(params: {
  contentEntityId: string;
  deps: FunctionHandlerDeps;
}) {
  return params.deps.storage.search.getSearchChunkReferenceRows({
    contentEntityId: params.contentEntityId,
    strategyKey: SEARCH_CHUNK_STRATEGY_KEY,
    strategyVersion: SEARCH_CHUNK_STRATEGY_VERSION,
  });
}

/** One step of the read. It starts only when the steps before it are done. */
const step = <A>(run: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

const getAgentReferenceContext = Effect.fnUntraced(function* (
  input: GetAgentReferenceContextInput,
  deps: FunctionHandlerDeps,
) {
  const { contentProcessing } = deps.pageInteractionsRuntimeWorkflow;
  const userId = deps.userId;
  if (!userId) {
    return yield* Effect.fail(new Error("User is not authenticated"));
  }

  const startedAt = performance.now();
  const loadedContentEntities = yield* getContentEntitiesEffect(
    {
      contentIds: uniqueContentIds(input.contentIds),
      includeHtml: false,
    },
    deps,
  );
  const contentLoadMs = Math.round(performance.now() - startedAt);
  const projected = yield* Effect.forEach(
    loadedContentEntities,
    Effect.fnUntraced(function* (loadedEntity) {
      const sourceStartedAt = performance.now();
      const [storedChunks, userAnnotations, activeRequest] = yield* Effect.all(
        [
          step(() =>
            getStoredSourceChunks({
              contentEntityId: loadedEntity.id,
              deps,
            }),
          ),
          step(() =>
            getUserAnnotations({
              contentEntityId: loadedEntity.id,
              userId,
              deps,
            }),
          ),
          step(() =>
            contentProcessing.findActiveContentProcessingRequestForContentEntity(
              {
                contentEntityId: loadedEntity.id,
                deps,
              },
            ),
          ),
        ],
        { concurrency: "unbounded" },
      );
      const reuseStoredChunks =
        !activeRequest &&
        "status" in loadedEntity &&
        loadedEntity.status === "indexing-done" &&
        storedChunks.length > 0 &&
        !needsRequiredMediaEnrichment(loadedEntity, {
          allowUnavailableTranscripts: false,
        });
      let rootContentEntity = loadedEntity;
      let blockEntities: SelectorEntity[];
      let canonicalChunks: Array<{
        selectorContentId: string;
        text: string;
        startTime?: number;
        endTime?: number;
      }>;
      if (reuseStoredChunks) {
        blockEntities = storedChunks.map((chunk) => {
          const selector = chunk.anchors[0]?.selector;
          if (!selector) {
            throw new Error(
              `Stored chunk ${chunk.id} has no primary citation anchor`,
            );
          }
          return {
            ...((selector.metadata ?? {}) as Record<string, unknown>),
            id: selector.id,
            type: "selector",
            external_id: selector.external_id ?? undefined,
            target_id: rootContentEntity.id,
          } as SelectorEntity;
        });
        canonicalChunks = storedChunks.map((chunk, index) => {
          const selector = blockEntities[index];
          return {
            selectorContentId: selector.id,
            text: chunk.text,
            ...("start_time" in selector &&
            typeof selector.start_time === "number"
              ? { startTime: selector.start_time }
              : {}),
            ...("end_time" in selector && typeof selector.end_time === "number"
              ? { endTime: selector.end_time }
              : {}),
          };
        });
      } else {
        if (
          activeRequest &&
          needsRequiredMediaEnrichment(loadedEntity, {
            allowUnavailableTranscripts: false,
          })
        ) {
          yield* step((signal) =>
            contentProcessing.waitForContentProcessingStage({
              deps,
              requestId: activeRequest.id,
              stage: "enrichment",
              signal,
            }),
          );
        }
        const [fullEntity] = yield* getContentEntitiesEffect(
          {
            contentIds: [loadedEntity.id],
            includeHtml: true,
            includeTranscript: true,
          },
          deps,
        );
        if (!fullEntity) {
          return yield* Effect.fail(
            new Error(`Content entity ${loadedEntity.id} is unavailable`),
          );
        }
        const enrichedEntity = yield* finishAfterStop(
          ensureContentEntityRequiredEnrichment({
            deps,
            entity: fullEntity,
            allowUnavailableTranscripts: false,
          }),
          {
            onLateFailure: (error) =>
              deps.services.backendSentry.captureException(error, {
                context: "agent-reference-context:enrichment",
                extras: { contentEntityId: fullEntity.id },
              }),
          },
        );
        rootContentEntity = enrichedEntity;
        const preparedChunks =
          yield* deps.pageInteractionsRuntimeWorkflow.materializeCanonicalChunks(
            {
              deps,
              userId,
              parentContentEntityId: enrichedEntity.id,
              parentLibraryId: enrichedEntity.id,
              parentContentType: enrichedEntity.type,
              externalId: enrichedEntity.external_id,
              row: { ...enrichedEntity },
            },
          );
        canonicalChunks = preparedChunks;
        blockEntities = preparedChunks.map((chunk) =>
          deps.pageInteractionsRuntimeWorkflow.buildCanonicalChunkReferenceEntity(
            {
              parentContentEntity: rootContentEntity,
              chunk,
            },
          ),
        );
      }
      if (canonicalChunks.length === 0) {
        return yield* Effect.fail(
          new NoReadableContentError(
            `Full content is unavailable for ${rootContentEntity.id}: enrichment produced no readable content blocks`,
          ),
        );
      }
      deps.services.logger.warn(
        "[agent-reference-context] source_preparation_latency",
        {
          contentEntityId: rootContentEntity.id,
          chunkSource: reuseStoredChunks ? "stored" : "prepared",
          chunkCount: canonicalChunks.length,
          elapsedMs: Math.round(performance.now() - sourceStartedAt),
        },
      );
      const sourceUrl = getContentEntityUrl(
        rootContentEntity,
        deps.services.runtimeConfig,
      );
      if (!sourceUrl) {
        return yield* Effect.fail(
          new Error(
            `Full content is unavailable for ${rootContentEntity.id}: source has no citable URL`,
          ),
        );
      }
      const blockEntitiesById = new Map(
        blockEntities.map((entity) => [entity.id, entity]),
      );
      return {
        rootContentEntity,
        source: {
          contentEntityId: rootContentEntity.id,
          title: getSourceTitle(rootContentEntity),
          url: sourceUrl,
          chunks: canonicalChunks.map((chunk) => {
            const blockEntity = blockEntitiesById.get(chunk.selectorContentId);
            if (!blockEntity) {
              throw new Error(
                `Full content is unavailable for ${rootContentEntity.id}: chunk ${chunk.selectorContentId} has no reference entity`,
              );
            }
            const startTime =
              typeof chunk.startTime === "number" &&
              Number.isFinite(chunk.startTime)
                ? chunk.startTime
                : undefined;
            const endTime =
              typeof chunk.endTime === "number" &&
              Number.isFinite(chunk.endTime)
                ? chunk.endTime
                : undefined;
            return {
              contentEntityId: chunk.selectorContentId,
              text: chunk.text,
              url:
                getReferencedContentEntityUrl(
                  blockEntity,
                  deps.services.runtimeConfig,
                  {
                    getParentEntity: (contentEntityId) =>
                      contentEntityId === rootContentEntity.id
                        ? rootContentEntity
                        : undefined,
                  },
                ) ?? sourceUrl,
              ...(startTime === undefined ? {} : { startTime }),
              ...(endTime === undefined ? {} : { endTime }),
            };
          }),
        } satisfies AgentSource,
        annotations: userAnnotations.annotations,
        blockEntities,
        annotationEntities: userAnnotations.contentEntities,
      };
    }),
    { concurrency: "unbounded" },
  );
  const sources = projected.map((item) => item.source);
  const annotations = projected.flatMap((item) => item.annotations);
  const contentEntitiesById = new Map<string, ContentEntity>();
  for (const entity of [
    ...projected.map((item) => item.rootContentEntity),
    ...projected.flatMap((item) => item.blockEntities),
    ...projected.flatMap((item) => item.annotationEntities),
  ]) {
    contentEntitiesById.set(entity.id, entity);
  }

  const promptReferences = [
    ...sources.flatMap((source) =>
      source.chunks.map((chunk) => ({
        contentEntityId: chunk.contentEntityId,
        text: chunk.text,
      })),
    ),
    ...annotations.map((annotation) => ({
      contentEntityId: annotation.contentEntityId,
      text: annotation.text,
    })),
  ];

  deps.services.logger.warn(
    "[agent-reference-context] full_content_projected",
    {
      sourceCount: sources.length,
      contentBlockCount: sources.reduce(
        (count, source) => count + source.chunks.length,
        0,
      ),
      userAnnotationCount: annotations.length,
      contentLoadMs,
      elapsedMs: Math.round(performance.now() - startedAt),
    },
  );

  return {
    contentEntities: [...contentEntitiesById.values()],
    promptReferences,
    sources,
    annotations,
  };
});

export class GetAgentReferenceContextLogic extends Logic<
  FunctionHandlerDeps,
  Record<string, never>
> {
  constructor(deps: FunctionHandlerDeps) {
    super({ deps, initialState: {} });
  }

  execute(
    input: GetAgentReferenceContextInput,
  ): Effect.Effect<GetAgentReferenceContextOutput, unknown> {
    return getAgentReferenceContext(input, this.deps);
  }
}
