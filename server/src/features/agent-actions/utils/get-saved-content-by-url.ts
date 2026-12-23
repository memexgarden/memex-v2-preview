import { Effect } from "effect";
import type {
  AgentSource,
  AgentSourceAnnotation,
} from "@app/common/features/page-interactions/handlers/types";
import { getContentIdForUrl } from "~/features/core/utils/page-interactions";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { invokeRead } from "./action-input";

export function getSavedContentByUrl(
  input: { url: string },
  deps: FunctionHandlerDeps,
): Effect.Effect<
  | { found: false; sources: []; annotations: [] }
  | {
      found: true;
      sources: [AgentSource];
      annotations: AgentSourceAnnotation[];
    },
  unknown
> {
  return Effect.gen(function* () {
    const { userId } = deps;
    if (!userId) {
      return yield* Effect.fail(new Error("User is not authenticated"));
    }

    const externalId = getContentIdForUrl(input.url.trim());
    const entity = yield* Effect.tryPromise({
      try: () =>
        deps.storage.pageInteractions.findContentInUserLibraryByExternalId(
          externalId,
          { user_id: userId, includeHtml: false, includeFullText: false },
        ),
      catch: (error) => error,
    });

    if (!entity) {
      return {
        found: false as const,
        sources: [] as [],
        annotations: [] as [],
      };
    }
    const referenceContext = (yield* invokeRead({
      deps,
      name: "get-agent-reference-context",
      input: { contentIds: [entity.id] },
    })) as {
      sources?: AgentSource[];
      annotations?: AgentSourceAnnotation[];
    };
    const source = referenceContext.sources?.find(
      (candidate) => candidate.contentEntityId === entity.id,
    );
    if (!source || !Array.isArray(referenceContext.annotations)) {
      return yield* Effect.fail(
        new Error(`Full content is unavailable for saved item ${entity.id}`),
      );
    }

    return {
      found: true as const,
      sources: [source] as [AgentSource],
      annotations: referenceContext.annotations.filter(
        (annotation) => annotation.sourceContentEntityId === entity.id,
      ),
    };
  });
}
