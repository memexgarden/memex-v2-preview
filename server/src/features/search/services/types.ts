import type { Effect } from "effect";

export interface LibraryInvalidationServiceInterface {
  createSession(): Promise<LibraryInvalidationSession>;
}

export interface LibraryInvalidationSession {
  observe(callbacks: {
    onError(error: Error): void;
    onEnd(): void;
    onNotification(payload: string | undefined): void;
  }): void;
  connect(): Promise<unknown>;
  listen(): Promise<unknown>;
  query: <Row extends Record<string, unknown>>(
    sql: string,
  ) => Promise<{ rows: Row[] }>;
  close(): Promise<void>;
}

export type SearchRpcParams = {
  apiUrl: string;
  rpcName: SearchRpcName;
  apiKey: string;
  authorizationHeader: string;
  payload: Record<string, unknown>;
};

export interface SearchServiceInterface {
  /** The database can still finish the statement of a request that stops. */
  executeSearchRpc(params: SearchRpcParams): Effect.Effect<unknown, unknown>;
}

export type SearchRpcName =
  | "lexical_search_v2"
  | "hybrid_search_v2"
  | "qdrant_hybrid_search_v1"
  | "qdrant_rerank_candidates_v1"
  | "qdrant_search_content_scope_v1";
