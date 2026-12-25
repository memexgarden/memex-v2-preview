import { Effect } from "effect";
import type {
  AgentSource,
  AgentSourceAnnotation,
} from "@app/common/features/page-interactions/handlers/types";
import { detectContentType } from "@app/common/features/core/utils/content/content-entity-utils";
import { isSharedContentType } from "@app/common/features/core/utils/content/content-id-policy";
import { getContentIdForUrl } from "~/features/core/utils/page-interactions";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { invokeRead } from "./action-input";

/** Profiles of two platforms can share one external ID, so the URL gives the type. */
function findSavedContentId({
  url,
  userId,
  storage,
}: {
  url: string;
  userId: string;
  storage: Pick<FunctionHandlerDeps["storage"], "pageInteractions" | "search">;
}): Effect.Effect<string | undefined, unknown> {
  const externalId = getContentIdForUrl(url);
  const type = detectContentType(url);
  if (isSharedContentType(type)) {
    return storage.search.findLibraryContentId({
      types:
        type === "youtube" || type === "youtubeShorts"
          ? ["youtube", "youtubeShorts"]
          : [type],
      externalId,
      userId,
    });
  }
  return Effect.tryPromise({
    try: () =>
      storage.pageInteractions.findContentInUserLibraryByExternalId(
        externalId,
        {
          user_id: userId,
          includeHtml: false,
          includeFullText: false,
        },
      ),
    catch: (error) => error,
  }).pipe(Effect.map((entity) => entity?.id));
}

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

    const contentId = yield* findSavedContentId({
      url: input.url.trim(),
      userId,
      storage: deps.storage,
    });

    if (!contentId) {
      return {
        found: false as const,
        sources: [] as [],
        annotations: [] as [],
      };
    }
    const referenceContext = (yield* invokeRead({
      deps,
      name: "get-agent-reference-context",
      input: { contentIds: [contentId] },
    })) as {
      sources?: AgentSource[];
      annotations?: AgentSourceAnnotation[];
    };
    const source = referenceContext.sources?.find(
      (candidate) => candidate.contentEntityId === contentId,
    );
    if (!source || !Array.isArray(referenceContext.annotations)) {
      return yield* Effect.fail(
        new Error(`Full content is unavailable for saved item ${contentId}`),
      );
    }

    return {
      found: true as const,
      sources: [source] as [AgentSource],
      annotations: referenceContext.annotations.filter(
        (annotation) => annotation.sourceContentEntityId === contentId,
      ),
    };
  });
}
