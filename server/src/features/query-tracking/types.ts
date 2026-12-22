import type { SearchResultEntity } from "@app/common/features/cloud-functions/services/types";
import type { FunctionHandlerDeps } from "../core/handlers/types";

export type QueryTrackingOperations = {
  recordUserQueryEvent: (
    input: UserQueryEventInput,
    deps: Pick<FunctionHandlerDeps, "storage">,
  ) => Promise<string | undefined>;
};

export type UserQueryEventInput = SearchQueryEventInput | ChatQueryEventInput;

export type SearchQueryEventInput = {
  type: "search-ai" | "search-fts";
  userId: string;
  query?: string;
  appliedFilters: unknown;
  results: SearchResultEntity[];
  /** The client's id of the search action, already checked to be a UUID. */
  searchRequestId?: string;
};

export type ChatQueryEventInput = {
  type: "chat-ai";
  userId: string;
  query: string;
  chatThreadContentEntityId: string;
};
