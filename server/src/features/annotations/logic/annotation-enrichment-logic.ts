import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import type {
  AnnotationEntity,
  ContentEntity,
  VideoScreenshotSelectorEntity,
} from "@app/common/features/page-interactions/types";
import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { BackendStorageModules } from "../../core/types";

function buildOutput(params: {
  rowId: string;
  metadata: Partial<AnnotationEntity>;
  updated: boolean;
  message?: string;
  includeEntity?: boolean;
}): EnrichContentOutput {
  return {
    success: true,
    updated: params.updated,
    message: params.message,
    ...(params.includeEntity
      ? {
          entity: {
            ...params.metadata,
            id: params.rowId,
            type: "annotation",
          } as AnnotationEntity,
        }
      : {}),
  };
}

function isYoutubeScreenshotSelector(
  entity: ContentEntity | null,
): entity is VideoScreenshotSelectorEntity {
  return (
    entity?.type === "selector" &&
    "selector_type" in entity &&
    entity.selector_type === "video_screenshot"
  );
}

type AnnotationEnrichmentLogicDeps = {
  storage: Pick<BackendStorageModules, "annotations" | "pageInteractions">;
  analyzeImage: (params: {
    path: string;
  }) => Effect.Effect<string | undefined, unknown>;
};

export class AnnotationEnrichmentLogic extends Logic<
  AnnotationEnrichmentLogicDeps,
  Record<string, never>
> {
  constructor(deps: AnnotationEnrichmentLogicDeps) {
    super({ deps, initialState: {} });
  }

  enrich(params: {
    entityId: string;
    userId: string;
    waitForEnrichment?: boolean;
  }): Effect.Effect<EnrichContentOutput, unknown> {
    const { pageInteractions } = this.deps.storage;
    return Effect.gen({ self: this }, function* () {
      const annotationLibraryId =
        (yield* Effect.tryPromise({
          try: () =>
            pageInteractions.findLibraryEntryId(params.entityId, params.userId),
          catch: (error) => error,
        })) ?? params.entityId;
      const annotation = yield* Effect.tryPromise({
        try: () =>
          pageInteractions.getContentEntityByUserLibraryId(
            annotationLibraryId,
            params.userId,
          ),
        catch: (error) => error,
      });

      if (!annotation || annotation.type !== "annotation") {
        return {
          success: true,
          updated: false,
          message: "No-op: annotation not found",
        };
      }

      const selectors = yield* this.loadReferencedYoutubeScreenshotSelectors({
        annotationContentId: annotation.id,
        userId: params.userId,
      });

      let updated = false;
      for (const selector of selectors) {
        const imageId = selector.image_id?.trim();
        if (selector.text?.trim() || !imageId) {
          continue;
        }
        const added = yield* this.addScreenshotText({
          selectorId: selector.id,
          path: `${params.userId}/${imageId}`,
        }).pipe(
          Effect.catch((error) =>
            Effect.sync(() => {
              console.warn(
                "[enrichAnnotationContent] Failed to analyze YouTube screenshot selector",
                {
                  annotationId: annotation.id,
                  selectorId: selector.id,
                  imageId,
                  error: error instanceof Error ? error.message : String(error),
                },
              );
              return false;
            }),
          ),
        );
        updated ||= added;
      }

      return buildOutput({
        rowId: annotation.id,
        metadata: annotation,
        updated,
        ...(params.waitForEnrichment ? { includeEntity: true } : {}),
      });
    }).pipe(Effect.uninterruptible);
  }

  private addScreenshotText(params: {
    selectorId: string;
    path: string;
  }): Effect.Effect<boolean, unknown> {
    return Effect.gen({ self: this }, function* () {
      const text = yield* this.deps.analyzeImage({ path: params.path });
      if (!text) {
        return false;
      }
      yield* Effect.tryPromise({
        try: () =>
          this.deps.storage.pageInteractions.patchContentEntityMetadata({
            contentEntityId: params.selectorId,
            patch: { text },
          }),
        catch: (error) => error,
      });
      return true;
    });
  }

  private loadReferencedYoutubeScreenshotSelectors(params: {
    annotationContentId: string;
    userId: string;
  }): Effect.Effect<VideoScreenshotSelectorEntity[], unknown> {
    const { annotations, pageInteractions } = this.deps.storage;
    return Effect.gen(function* () {
      const contentIds = yield* Effect.tryPromise({
        try: () =>
          annotations.listReferencedContentIds(params.annotationContentId),
        catch: (error) => error,
      });
      const entities = yield* Effect.forEach(
        contentIds,
        (contentId) =>
          Effect.tryPromise({
            try: () =>
              pageInteractions.getContentEntitiesByIds([contentId], {
                user_id: params.userId,
              }),
            catch: (error) => error,
          }),
        { concurrency: "unbounded" },
      );
      return entities
        .map(([entity]) => entity ?? null)
        .filter(isYoutubeScreenshotSelector);
    });
  }
}
