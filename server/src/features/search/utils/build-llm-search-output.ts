import { Effect } from "effect";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type {
  ReferencesByResultId,
  SearchContentLlmReadyNote,
  SearchContentLlmReadyOutput,
  SearchContentLlmReadyReference,
  SearchContentLlmReadyResult,
  SearchContentMeta,
} from "@app/common/features/cloud-functions/services/types";
import type { TranscriptSegment } from "@app/common/features/youtube/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { readEffect } from "../../core/utils/read-effect";
import { materializeCanonicalChunks } from "../indexing/shared/canonical-chunks";
import { buildAnnotationYaml } from "./llm-output-annotation";
import { buildTranscriptChunks } from "./llm-output-media";
import {
  formatLlmReadyContent,
  formatLlmReadyEntity,
} from "./format-llm-search-output";
import {
  getAttachedAnnotationEntities,
  getNonReplyReferenceIds,
  resolveEntityUrl,
} from "./search-result-references";
import {
  getEntityRecord,
  resolveCreatedAt,
  type MaybeContentEntity,
} from "./llm-output-fields";
import type { CanonicalChunkSpec } from "../types";

const loadCanonicalChunks = (params: {
  deps: FunctionHandlerDeps;
  userId: string;
  entity: MaybeContentEntity;
}): Effect.Effect<CanonicalChunkSpec[], unknown> =>
  readEffect(() =>
    materializeCanonicalChunks({
      deps: params.deps,
      userId: params.userId,
      parentContentEntityId: params.entity.id,
      parentLibraryId: params.entity.id,
      parentContentType: params.entity.type,
      externalId: params.entity.external_id ?? null,
      row: getEntityRecord(params.entity),
    }),
  );

const fetchYoutubeTranscriptChunks = (
  deps: FunctionHandlerDeps,
  entity: MaybeContentEntity,
): Effect.Effect<TranscriptSegment[] | undefined> => {
  const { youtubeTranscripts } = deps.services;
  const videoId =
    entity.type === "youtube" && typeof entity.external_id === "string"
      ? entity.external_id.trim()
      : "";
  if (!videoId || !youtubeTranscripts) {
    return Effect.succeed(undefined);
  }
  // A result without its transcript is still useful.
  return readEffect(() =>
    youtubeTranscripts.fetchTranscript(videoId, "en"),
  ).pipe(Effect.catch(() => Effect.succeed(undefined)));
};

function buildLlmReadyReferences(params: {
  deps: FunctionHandlerDeps;
  userId: string;
  ownerId: string;
  referencesByResultId: ReferencesByResultId;
  entityById: Map<string, ContentEntity>;
  remainingAnnotationDepth: number;
}): Effect.Effect<
  Record<string, SearchContentLlmReadyReference> | undefined,
  unknown
> {
  return Effect.gen(function* () {
    const referenceIds = getNonReplyReferenceIds(
      params.referencesByResultId[params.ownerId]?.contentEntityIds,
    );
    const references: Record<string, SearchContentLlmReadyReference> = {};

    for (const referenceId of referenceIds) {
      const entity = params.entityById.get(referenceId) as
        MaybeContentEntity | undefined;

      if (!entity) {
        continue;
      }

      const builtReference = yield* buildLlmReadyEntity({
        deps: params.deps,
        userId: params.userId,
        entity,
        referencesByResultId: params.referencesByResultId,
        entityById: params.entityById,
        includeUserNotes: false,
        remainingAnnotationDepth:
          entity.type === "annotation"
            ? params.remainingAnnotationDepth - 1
            : params.remainingAnnotationDepth,
      });
      const url = resolveEntityUrl({
        entity,
        entityById: params.entityById,
        referencesByResultId: params.referencesByResultId,
        runtimeConfig: params.deps.services.runtimeConfig,
      });

      if (!builtReference || !url) {
        continue;
      }

      references[url] = builtReference;
    }

    return Object.keys(references).length > 0 ? references : undefined;
  });
}

function buildLlmReadyEntity(params: {
  deps: FunctionHandlerDeps;
  userId: string;
  entity: MaybeContentEntity;
  referencesByResultId: ReferencesByResultId;
  entityById: Map<string, ContentEntity>;
  includeUserNotes?: boolean;
  remainingAnnotationDepth?: number;
}): Effect.Effect<
  SearchContentLlmReadyResult | SearchContentLlmReadyReference | null,
  unknown
> {
  return Effect.gen(function* () {
    const url = resolveEntityUrl({
      entity: params.entity,
      entityById: params.entityById,
      referencesByResultId: params.referencesByResultId,
      runtimeConfig: params.deps.services.runtimeConfig,
    });
    if (!url) {
      return null;
    }

    const result = formatLlmReadyEntity({
      entity: params.entity,
      url,
      entityById: params.entityById,
      referencesByResultId: params.referencesByResultId,
    });

    if (params.entity.type !== "annotation") {
      const chunks = yield* loadCanonicalChunks({
        deps: params.deps,
        userId: params.userId,
        entity: params.entity,
      });
      const transcriptChunks = buildTranscriptChunks({
        entity: params.entity,
        chunks,
      });
      const fetchedTranscript = transcriptChunks
        ? undefined
        : yield* fetchYoutubeTranscriptChunks(params.deps, params.entity);
      Object.assign(
        result,
        formatLlmReadyContent({
          entity: params.entity,
          chunks,
          transcriptChunks,
          fetchedTranscript,
        }),
      );
    }

    const remainingAnnotationDepth = params.remainingAnnotationDepth ?? 1;
    if (params.entity.type === "annotation" && remainingAnnotationDepth > 0) {
      const references = yield* buildLlmReadyReferences({
        deps: params.deps,
        userId: params.userId,
        ownerId: params.entity.id,
        referencesByResultId: params.referencesByResultId,
        entityById: params.entityById,
        remainingAnnotationDepth,
      });

      if (references) {
        result.references = references;
      }
    }

    if (
      params.entity.type !== "annotation" &&
      params.includeUserNotes !== false
    ) {
      for (const id of getNonReplyReferenceIds(
        params.referencesByResultId[params.entity.id]?.contentEntityIds,
      )) {
        const post = params.entityById.get(id);
        if (post?.type !== "twitter" && post?.type !== "linkedin") continue;
        const postUrl = resolveEntityUrl({
          entity: post as MaybeContentEntity,
          entityById: params.entityById,
          referencesByResultId: params.referencesByResultId,
          runtimeConfig: params.deps.services.runtimeConfig,
        });
        if (!postUrl) continue;
        result.references ??= {};
        result.references[postUrl] = {
          contentEntityId: post.id,
          type: post.type,
          url: postUrl,
          createdAt: resolveCreatedAt(post.created_at),
          text: post.text ?? "",
        };
      }
    }

    if (params.includeUserNotes !== false) {
      const notes = getAttachedAnnotationEntities({
        ownerId: params.entity.id,
        referencesByResultId: params.referencesByResultId,
        entityById: params.entityById,
      });
      if (notes.length > 0) {
        const userNotes: SearchContentLlmReadyNote[] = [];

        for (const annotation of notes) {
          const references = yield* buildLlmReadyReferences({
            deps: params.deps,
            userId: params.userId,
            ownerId: annotation.id,
            referencesByResultId: params.referencesByResultId,
            entityById: params.entityById,
            remainingAnnotationDepth: 1,
          });

          userNotes.push({
            type: "annotation",
            url,
            createdAt: resolveCreatedAt(annotation.created_at),
            text: buildAnnotationYaml({
              annotation,
              resolvedReferenceIds: getNonReplyReferenceIds(
                params.referencesByResultId[annotation.id]?.contentEntityIds,
              ),
              entityById: params.entityById,
              referencesByResultId: params.referencesByResultId,
            }),
            ...(references ? { references } : {}),
          });
        }

        result.user_notes = userNotes;
      }
    }

    return result;
  });
}

type LlmSearchOutputInput = {
  deps: FunctionHandlerDeps;
  userId: string;
  results: ContentEntity[];
  referencesByResultId: ReferencesByResultId;
  entityById: Map<string, ContentEntity>;
  meta: SearchContentMeta;
};

const buildLlmReadySearchOutputEffect = Effect.fnUntraced(function* (
  params: LlmSearchOutputInput,
): Effect.fn.Return<SearchContentLlmReadyOutput, unknown> {
  const resultsByUrl = new Map<string, SearchContentLlmReadyResult>();
  const matchingAnnotationsByUrl = new Map<
    string,
    Map<string, SearchContentLlmReadyResult>
  >();

  for (const entity of params.results) {
    const llmReadyEntity = yield* buildLlmReadyEntity({
      deps: params.deps,
      userId: params.userId,
      entity: entity as MaybeContentEntity,
      referencesByResultId: params.referencesByResultId,
      entityById: params.entityById,
    });

    const url = resolveEntityUrl({
      entity: entity as MaybeContentEntity,
      entityById: params.entityById,
      referencesByResultId: params.referencesByResultId,
      runtimeConfig: params.deps.services.runtimeConfig,
    });
    if (!llmReadyEntity || !url) {
      continue;
    }

    if (entity.type === "annotation" && llmReadyEntity.text) {
      let annotations = matchingAnnotationsByUrl.get(url);
      if (!annotations) {
        annotations = new Map();
        matchingAnnotationsByUrl.set(url, annotations);
      }
      if (!annotations.has(entity.id)) {
        annotations.set(entity.id, llmReadyEntity);
      }
    }

    const existing = resultsByUrl.get(url);
    const isInlineResult =
      entity.type === "annotation" || entity.type === "chatThread";
    const existingIsInline =
      existing?.type === "annotation" || existing?.type === "chatThread";

    if (!existing || (!isInlineResult && existingIsInline)) {
      resultsByUrl.set(url, llmReadyEntity);
    }
  }

  for (const [url, annotations] of matchingAnnotationsByUrl) {
    const source = resultsByUrl.get(url);
    if (
      !source ||
      source.type === "annotation" ||
      source.type === "chatThread"
    ) {
      continue;
    }

    const attachedAnnotationIds = new Set(
      getAttachedAnnotationEntities({
        ownerId: source.contentEntityId,
        referencesByResultId: params.referencesByResultId,
        entityById: params.entityById,
      }).map((annotation) => annotation.id),
    );
    for (const [id, annotation] of annotations) {
      if (attachedAnnotationIds.has(id)) {
        continue;
      }

      const userNotes = (source.user_notes ??= []);
      userNotes.push({
        type: "annotation",
        url: annotation.url,
        createdAt: annotation.createdAt,
        ...(annotation.title ? { title: annotation.title } : {}),
        text: annotation.text,
        ...(annotation.media ? { media: annotation.media } : {}),
        ...(annotation.references ? { references: annotation.references } : {}),
      });
    }
  }

  return {
    results: [...resultsByUrl.values()],
    meta: params.meta,
  };
});

export const buildLlmReadySearchOutput = (
  params: LlmSearchOutputInput,
): Promise<SearchContentLlmReadyOutput> =>
  runBoundaryEffect(buildLlmReadySearchOutputEffect(params), {
    signal: params.deps.request?.signal,
  });
