import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  AgentSource,
  AgentSourceAnnotation,
} from "@app/common/features/page-interactions/handlers/types";
import { detectContentType } from "@app/common/features/core/utils/content/content-entity-utils";
import { getContentIdForUrl } from "~/features/core/utils/page-interactions";
import type { SearchStorageInterface } from "../../search/storage/types";
import type {
  SavedContentByUrl,
  SavedContentByUrlLogicInterface,
} from "../types";

type SavedContentByUrlLogicDeps = {
  storage: { search: Pick<SearchStorageInterface, "findLibraryContentId"> };
  readReferenceContext(contentId: string): Effect.Effect<
    {
      sources?: AgentSource[];
      annotations?: AgentSourceAnnotation[];
    },
    unknown
  >;
};

/** Profiles of two platforms can share one external ID, so the URL gives the type. */
function getLookupTypes(url: string) {
  const type = detectContentType(url);
  switch (type) {
    case "youtube":
    case "youtubeShorts":
      return ["youtube" as const, "youtubeShorts" as const];
    case "web":
      return ["web" as const, "substack" as const];
    default:
      return [type];
  }
}

export class SavedContentByUrlLogic
  extends Logic<SavedContentByUrlLogicDeps, Record<string, never>>
  implements SavedContentByUrlLogicInterface
{
  constructor(deps: SavedContentByUrlLogicDeps) {
    super({ deps, initialState: {} });
  }

  find({
    url,
    userId,
  }: {
    url: string;
    userId: string;
  }): Effect.Effect<SavedContentByUrl, unknown> {
    return Effect.gen({ self: this }, function* () {
      const contentId = yield* this.deps.storage.search.findLibraryContentId({
        types: getLookupTypes(url),
        externalId: getContentIdForUrl(url),
        userId,
      });
      if (!contentId) {
        return { found: false, sources: [], annotations: [] };
      }

      const { sources, annotations } =
        yield* this.deps.readReferenceContext(contentId);
      const source = sources?.find(
        (candidate) => candidate.contentEntityId === contentId,
      );
      if (!source || !Array.isArray(annotations)) {
        return yield* Effect.fail(
          new Error(`Full content is unavailable for saved item ${contentId}`),
        );
      }
      return {
        found: true,
        sources: [source],
        annotations: annotations.filter(
          (annotation) => annotation.sourceContentEntityId === contentId,
        ),
      };
    });
  }
}
