import { Effect } from "effect";
import type {
  ImageMediaEntry,
  TiktokContentEntity,
} from "@app/common/features/page-interactions/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { reportAsyncEnrichmentIssue } from "../../core/utils/async-enrichment-error-reporting";
import { attempt } from "../../core/utils/attempt";

type TiktokMediaEntry = TiktokContentEntity["media"][number];

export function analyzeTiktokMedia(params: {
  deps: Pick<FunctionHandlerDeps, "services" | "imageAnalysisWorkflow">;
  userId: string | null;
  media: TiktokContentEntity["media"];
  entityId: string;
}): Effect.Effect<{
  media: TiktokContentEntity["media"];
  updated: boolean;
  errors: string[];
}> {
  const { deps, entityId, userId } = params;
  return Effect.gen(function* () {
    if (!deps.services.openRouter) {
      return { media: params.media, updated: false, errors: [] };
    }

    let updated = false;
    const errors: string[] = [];
    const describe = (
      image: ImageMediaEntry | undefined,
    ): Effect.Effect<string | undefined> => {
      const sourceUrl = image?.original_url;
      if (!sourceUrl?.trim() || image?.description?.trim()) {
        return Effect.succeed(undefined);
      }
      return attempt(async (signal) =>
        deps.imageAnalysisWorkflow.analyzeRemoteImageForIndexing(
          { sourceUrl },
          { signal },
        ),
      ).pipe(
        Effect.map((description) => {
          if (description) updated = true;
          return description || undefined;
        }),
        // One image that fails does not lose the paid result of another.
        Effect.catch((error) =>
          Effect.sync(() => {
            errors.push(
              `Failed to analyze TikTok image asset ${image?.asset_id ?? sourceUrl}: ${
                error instanceof Error ? error.message : String(error)
              }`,
            );
            reportAsyncEnrichmentIssue({
              backendSentry: deps.services.backendSentry,
              error,
              contentType: "tiktok",
              stage: "analyze-image",
              entityId,
              userId,
            });
            return undefined;
          }),
        ),
      );
    };

    const media = yield* Effect.forEach(
      params.media,
      (entry): Effect.Effect<TiktokMediaEntry> =>
        entry.type === "image"
          ? Effect.map(describe(entry), (description) =>
              description ? { ...entry, description } : entry,
            )
          : Effect.map(describe(entry.thumbnail), (description) =>
              description && entry.thumbnail
                ? { ...entry, thumbnail: { ...entry.thumbnail, description } }
                : entry,
            ),
      { concurrency: "unbounded" },
    );
    return { media, updated, errors };
  });
}
