import { Effect } from "effect";
import type {
  ExecuteViewSearchInput,
  ExecuteViewSearchOutput,
  ViewExpression,
} from "@app/common/features/views/types";
import type { SearchIncludeNotesOption } from "@app/common/features/cloud-functions/services/types";
import { readEffect } from "~/features/core/utils/read-effect";
import type { ViewSearchContext } from "../types";

/** The search takes its signal from the request of the caller, so it gets none here. */
export function searchViewContent(
  search: ViewSearchContext["search"],
  params: {
    userId: string;
    query?: string;
    rewriteQuery?: boolean;
    forceFullQueryProcessing?: boolean;
    viewIds?: string[];
    includeUserLibrary?: boolean;
    scopeExpression?: ViewExpression;
    contentEntityIds?: string[];
    tagIds?: string[];
    contentTypes?: ExecuteViewSearchInput["contentTypes"];
    timeRange?: ExecuteViewSearchInput["timeRange"];
    sortBy?: ExecuteViewSearchInput["sortBy"];
    offset?: number;
    limit?: number;
    enableRerank?: boolean;
    rerankWindow?: number;
    includeChunkContext?: boolean;
    includeNotes?: SearchIncludeNotesOption;
  },
): Effect.Effect<ExecuteViewSearchOutput, unknown> {
  return readEffect(() =>
    search(
      {
        raw: true,
        query: params.query,
        rewriteQuery: params.rewriteQuery,
        forceFullQueryProcessing: params.forceFullQueryProcessing,
        viewIds: params.viewIds,
        includeUserLibrary: params.includeUserLibrary,
        scopeExpression: params.scopeExpression,
        contentEntityIds: params.contentEntityIds,
        tag_ids: params.tagIds,
        tagMatchStrategy: params.tagIds ? "OR" : undefined,
        contentTypes: params.contentTypes,
        timeRange: params.timeRange,
        sortBy: params.sortBy,
        offset: params.offset,
        limit: params.limit,
        enableRerank: params.enableRerank,
        rerankWindow: params.rerankWindow,
        includeChunkContext: params.includeChunkContext,
        includeTags: true,
        includeNotes: params.includeNotes,
      },
      params.userId,
    ),
  ).pipe(Effect.map((output) => output as ExecuteViewSearchOutput));
}
