import { Logic } from "@app/common/features/core/logic/logic";
import { Effect } from "effect";
import type {
  FetchedSocialContent,
  GetContentOutput,
} from "@app/common/features/content-api/types";
import type {
  AgentSource,
  AgentSourceAnnotation,
  SaveContentUrlOutput,
} from "@app/common/features/page-interactions/handlers/types";
import type { GetContentParams } from "../types";
import { NoReadableContentError } from "../../core/errors/no-readable-content-error";
import { getReturnedContentEntityId } from "../../core/utils/get-returned-content-entity-id";

export type GetContentDependencies = {
  fetchSocialContent: (params: {
    userId: string;
    url: string;
  }) => Effect.Effect<FetchedSocialContent, unknown>;
  withMemexGardenContent: <T>(params: {
    urls: string[];
    signal: AbortSignal;
    run: () => Effect.Effect<T, unknown>;
  }) => Effect.Effect<T, unknown>;
};

export class GetContentLogic extends Logic<
  GetContentDependencies,
  Record<string, never>
> {
  constructor(deps: GetContentDependencies) {
    super({ deps, initialState: {} });
  }

  execute(params: GetContentParams): Effect.Effect<GetContentOutput, unknown> {
    if (params.mode === "fetch") {
      return Effect.gen({ self: this }, function* () {
        const content = yield* this.deps.withMemexGardenContent({
          urls: [params.url],
          signal: params.signal,
          run: () =>
            this.deps.fetchSocialContent({
              userId: params.userId,
              url: params.url,
            }),
        });
        return { mode: "fetch" as const, content };
      });
    }

    // Rule W: saving a URL to the caller's library is a user write and finishes even if the caller disconnects.
    return Effect.gen({ self: this }, function* () {
      const invokeRegisteredFunction = params.invokeRegisteredFunction;
      if (!invokeRegisteredFunction) {
        return yield* Effect.fail(
          new Error("Saving is unavailable in this runtime"),
        );
      }
      // The save function fetches from memex.garden itself when it must.
      const saved = yield* Effect.tryPromise({
        try: () =>
          invokeRegisteredFunction("save-content-entity", {
            data: { url: params.url },
            waitForEnrichment: true,
          }) as Promise<SaveContentUrlOutput>,
        catch: (error) => error,
      });
      const contentId = getReturnedContentEntityId(saved.entity);
      if (!contentId) {
        return yield* Effect.fail(new Error("The saved content has no ID"));
      }
      const referenceContext = yield* Effect.tryPromise({
        try: () =>
          invokeRegisteredFunction("get-agent-reference-context", {
            contentIds: [contentId],
          }) as Promise<{
            sources?: AgentSource[];
            annotations?: AgentSourceAnnotation[];
          }>,
        catch: (error) => error,
      }).pipe(
        Effect.catch((error) =>
          error instanceof NoReadableContentError
            ? Effect.succeed(null)
            : Effect.fail(error),
        ),
      );
      if (!referenceContext) {
        return {
          mode: "save" as const,
          contentEntityId: contentId,
          sources: [],
          annotations: [],
        };
      }
      const source = referenceContext.sources?.find(
        (candidate) => candidate.contentEntityId === contentId,
      );
      if (!source || !Array.isArray(referenceContext.annotations)) {
        return yield* Effect.fail(
          new Error(`Full content is unavailable for saved item ${contentId}`),
        );
      }
      const annotations = referenceContext.annotations.filter(
        (annotation) => annotation.sourceContentEntityId === contentId,
      );
      return {
        mode: "save" as const,
        contentEntityId: contentId,
        sources: [source],
        annotations,
      };
    }).pipe(Effect.uninterruptible);
  }
}
