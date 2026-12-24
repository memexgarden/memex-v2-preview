import {
  resolveSearchFilterViewKeywords,
  resolveViewExpressionContentEntityIds,
} from "~/features/search/utils/qdrant-view-keywords";
import { SearchRetrievalLogic } from "~/features/search/logic/search-retrieval-logic";
import { runBoundaryEffect } from "../utils/boundary-effect";
import type { BackendLogicProps, FunctionHandlerDeps } from "../handlers/types";
import type { SearchWorkflow } from "../handlers/search-workflow-types";

/** Adds the operations that read Storage to the search workflow. */
export function bindSearchWorkflow({
  storage,
  services,
  searchWorkflow,
}: BackendLogicProps<
  "search" | "searchQdrant" | "searchViewKeywords",
  "search"
> &
  Pick<FunctionHandlerDeps, "searchWorkflow">): SearchWorkflow {
  const retrieval = new SearchRetrievalLogic({
    storage,
    services,
    directQueries: storage.search.directQueries,
    directUserScopeEnabled: searchWorkflow.directQdrantUserScopeEnabled,
  });
  const viewKeywordsDeps = {
    viewStorage: storage.searchViewKeywords,
    qdrant: storage.searchQdrant,
  };

  return {
    ...searchWorkflow,
    retrieve: ({ signal, ...input }) =>
      runBoundaryEffect(retrieval.execute(input), { signal }),
    resolveSearchFilterViewKeywords: ({ signal, ...input }) =>
      runBoundaryEffect(
        resolveSearchFilterViewKeywords({ ...input, ...viewKeywordsDeps }),
        { signal },
      ),
    resolveViewExpressionContentEntityIds: ({ signal, ...input }) =>
      runBoundaryEffect(
        resolveViewExpressionContentEntityIds({
          ...input,
          ...viewKeywordsDeps,
        }),
        { signal },
      ),
  };
}
