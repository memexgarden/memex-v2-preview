import { Effect, Option } from "effect";
import { attemptSync } from "../../core/utils/attempt";
import type { MemexV1Projection } from "./contracts";
import {
  chunks,
  earliestContentItems,
} from "./memex-v1-migration-worker-helpers";
import type {
  MigrationRun,
  MigrationWorkerContext,
} from "./migration-worker-context";

/** Chooses one reachable page of each type and the best annotated page. */
export function selectRepresentativeContent(
  context: Pick<
    MigrationWorkerContext,
    "backendContext" | "createFunctionDeps"
  >,
  {
    run,
    fullProjection,
    preferredSourceIds,
  }: {
    run: Pick<MigrationRun, "destination_user_id">;
    fullProjection: MemexV1Projection;
    preferredSourceIds?: Partial<Record<string, string>>;
  },
) {
  return Effect.gen(function* () {
    const annotationsByParent = new Map<
      string,
      typeof fullProjection.annotations
    >();
    for (const annotation of fullProjection.annotations) {
      const annotations =
        annotationsByParent.get(annotation.parentContentId) ?? [];
      annotations.push(annotation);
      annotationsByParent.set(annotation.parentContentId, annotations);
    }
    const tagCountByContent = new Map<string, number>();
    for (const relationship of fullProjection.contentTagRelationships) {
      tagCountByContent.set(
        relationship.contentId,
        (tagCountByContent.get(relationship.contentId) ?? 0) + 1,
      );
    }
    const uniqueContent = earliestContentItems(fullProjection.content);
    const scoreContent = (contentId: string): number => {
      const annotations = annotationsByParent.get(contentId) ?? [];
      return (
        annotations.filter(
          (annotation) => annotation.selector && annotation.comment,
        ).length *
          1_000 +
        annotations.filter((annotation) => annotation.selector).length * 100 +
        annotations.filter((annotation) => annotation.comment).length * 20 +
        (tagCountByContent.get(contentId) ?? 0)
      );
    };
    const compareCandidates = (
      left: (typeof uniqueContent)[number],
      right: (typeof uniqueContent)[number],
    ): number =>
      scoreContent(right.contentId) - scoreContent(left.contentId) ||
      Date.parse(left.sourceCreatedAt) - Date.parse(right.sourceCreatedAt);

    const annotatedWebCandidates = uniqueContent
      .filter(
        (item) =>
          item.sourceContentType === "web" &&
          (annotationsByParent.get(item.contentId)?.length ?? 0) > 0,
      )
      .sort(compareCandidates);
    let preferredAnnotatedWeb:
      | {
          item: (typeof uniqueContent)[number];
          expectedPreviewImageUrl: string;
        }
      | undefined;
    for (const batch of chunks(annotatedWebCandidates.slice(0, 60), 5)) {
      const fetched = yield* Effect.forEach(
        batch,
        (item) =>
          context.backendContext.pageInteractionsRuntimeWorkflow
            .fetchPublicWebPageContent({
              url: item.url,
              service: context.backendContext.services.pageInteractions,
              logger: context.backendContext.services.logger,
            })
            .pipe(
              Effect.orElseSucceed(() => null),
              Effect.map((metadata) => ({ item, metadata })),
            ),
        { concurrency: "unbounded" },
      );
      const match = fetched.find((result) => result.metadata?.image_url);
      if (match?.metadata?.image_url) {
        preferredAnnotatedWeb = {
          item: match.item,
          expectedPreviewImageUrl: match.metadata.image_url,
        };
        break;
      }
    }

    const annotatedCandidates = uniqueContent
      .filter(
        (item) => (annotationsByParent.get(item.contentId)?.length ?? 0) > 0,
      )
      .sort(compareCandidates);
    const annotationParent =
      preferredAnnotatedWeb?.item ?? annotatedCandidates[0];
    if (!annotationParent) {
      return yield* Effect.fail(
        new Error("Could not find a usable V1 annotation sample"),
      );
    }
    const selectedAnnotation = (
      annotationsByParent.get(annotationParent.contentId) ?? []
    ).sort(
      (left, right) =>
        Number(Boolean(right.selector && right.comment)) -
          Number(Boolean(left.selector && left.comment)) ||
        Number(Boolean(right.selector)) - Number(Boolean(left.selector)) ||
        Number(Boolean(right.comment)) - Number(Boolean(left.comment)),
    )[0];
    if (!selectedAnnotation) {
      return yield* Effect.fail(
        new Error("Could not resolve the selected V1 annotation"),
      );
    }

    const findReachableRepresentative = <T>(
      sourceContentType: string,
      preflight: (url: string) => Effect.Effect<T, unknown>,
      accept: (value: T) => boolean = () => true,
    ) =>
      Effect.gen(function* () {
        const preferredSourceId = preferredSourceIds?.[sourceContentType];
        const candidates = uniqueContent
          .filter((item) => item.sourceContentType === sourceContentType)
          .sort(
            (left, right) =>
              Number(right.sourceId === preferredSourceId) -
                Number(left.sourceId === preferredSourceId) ||
              left.sourceId.localeCompare(right.sourceId),
          );
        for (const item of candidates.slice(0, 20)) {
          // A sample should choose a currently fetchable source
          // without persisting each failed candidate first.
          const reached = yield* preflight(item.url).pipe(
            Effect.retry({ times: 1 }),
            Effect.option,
          );
          if (Option.isSome(reached) && accept(reached.value)) return item;
        }
        return null;
      });
    const sampleDeps = yield* attemptSync(() =>
      context.createFunctionDeps(run.destination_user_id),
    );
    const [reachableFacebook, reachableInstagramProfile, reachableLinkedIn] =
      yield* Effect.all(
        [
          findReachableRepresentative("facebook", (url) =>
            context.backendContext.socialSaveWorkflow.getFacebookPostData({
              deps: sampleDeps,
              sourceUrl: url,
            }),
          ),
          findReachableRepresentative("instagramProfile", (url) =>
            context.backendContext.socialSaveWorkflow.getInstagramProfileData({
              sourceUrl: url,
            }),
          ),
          findReachableRepresentative(
            "linkedin",
            (url) =>
              context.backendContext.socialSaveWorkflow.getLinkedInPostSaveData(
                url,
                context.backendContext.services.linkedIn,
              ),
            (post) => post.quotedPostUrl == null,
          ),
        ],
        { concurrency: "unbounded" },
      );

    const selectedByType = new Map<string, (typeof uniqueContent)[number]>([
      [annotationParent.sourceContentType, annotationParent],
    ]);
    if (reachableFacebook) {
      selectedByType.set("facebook", reachableFacebook);
    }
    if (reachableInstagramProfile) {
      selectedByType.set("instagramProfile", reachableInstagramProfile);
    }
    if (reachableLinkedIn) {
      selectedByType.set("linkedin", reachableLinkedIn);
    }
    for (const item of [...uniqueContent].sort(compareCandidates)) {
      if (!selectedByType.has(item.sourceContentType)) {
        selectedByType.set(item.sourceContentType, item);
      }
    }
    const selectedContent = [...selectedByType.values()].sort((left, right) =>
      left.contentType.localeCompare(right.contentType),
    );
    const selectedContentIds = new Set(
      selectedContent.map((item) => item.contentId),
    );
    const contentTagRelationships =
      fullProjection.contentTagRelationships.filter((relationship) =>
        selectedContentIds.has(relationship.contentId),
      );
    const annotationTagRelationships =
      fullProjection.annotationTagRelationships.filter(
        (relationship) => relationship.annotationId === selectedAnnotation.id,
      );
    const tagIds = new Set(
      [...contentTagRelationships, ...annotationTagRelationships].map(
        (relationship) => relationship.tagId,
      ),
    );
    const sampleProjection: MemexV1Projection = {
      ...fullProjection,
      content: selectedContent,
      tags: fullProjection.tags.filter((tag) => tagIds.has(tag.id)),
      annotations: [selectedAnnotation],
      contentTagRelationships,
      annotationTagRelationships,
    };

    return {
      preferredAnnotatedWeb,
      selectedAnnotation,
      selectedByType,
      selectedContent,
      contentTagRelationships,
      sampleProjection,
    };
  });
}
