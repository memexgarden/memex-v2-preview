import { createClient } from "@supabase/supabase-js";
import type { SearchRetrievalExecutor } from "@app/common/features/page-interactions/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { BackendDatabase } from "../../core/database/database";
import { getEnv } from "../../core/utils/env";
import { resolveSearchRetrievalBackend } from "./retrieval-backend";
import { getSearchRetrievalConfiguration } from "./search-configuration";
import type {
  SearchRetrievalTiming,
  PreResolvedQdrantSearchScope,
} from "../logic/types";

const getRequestApiKey = (request: Request): string | null => {
  const apiKey =
    request.headers.get("x-memex-key") ??
    request.headers.get("apiKey") ??
    request.headers.get("x-api-key");

  return apiKey?.trim() || null;
};

const getRequestAuthorizationHeader = (request: Request): string | null =>
  request.headers.get("authorization")?.trim() || null;

export const getSearchRouting = (deps: FunctionHandlerDeps) =>
  deps.searchRuntimeWorkflow.resolveApiRouting((name) =>
    name === "MEMEX_API_URL" ? deps.getApiUrl() : getEnv(name),
  );

/** Search RPCs run only with the service-role key, never as the user. */
export const getDirectRpcAuthContext = (
  deps: FunctionHandlerDeps,
): {
  apiKey: string;
  authorizationHeader: string;
} => {
  const serviceRoleKey = getEnv("MEMEX_SERVICE_ROLE_KEY").trim();
  if (serviceRoleKey.length === 0) {
    const error = new Error(
      "MEMEX_SERVICE_ROLE_KEY environment variable is not set; search requires it",
    );
    deps.services.backendSentry.captureException(error, {
      context: "search:missing-service-role-key",
    });
    throw error;
  }

  return {
    apiKey: serviceRoleKey,
    authorizationHeader: `Bearer ${serviceRoleKey}`,
  };
};

export const executeSearchRetrievalRpc = async (
  deps: FunctionHandlerDeps,
  params: Parameters<SearchRetrievalExecutor>[0] & {
    apiUrl: string;
    apiKey: string;
    authorizationHeader: string;
  },
  onRetrievalTiming?: (timing: SearchRetrievalTiming) => void,
  preResolvedScope?: PreResolvedQdrantSearchScope,
): Promise<unknown> => {
  const startedAt = Date.now();
  const configuration = getSearchRetrievalConfiguration();
  const logTiming =
    getEnv("NODE_ENV") !== "test" || getEnv("SEARCH_TIMING_LOGS") === "true";
  let selectedBackend: "postgres" | "qdrant" | "unresolved" = "unresolved";
  try {
    if (typeof params.payload.p_user_id === "string") {
      selectedBackend = resolveSearchRetrievalBackend(
        params.payload.p_user_id,
        configuration,
      );
    }
    return await deps.searchWorkflow.retrieve({
      params,
      context: params,
      configuration,
      preResolvedScope,
      signal: deps.request?.signal,
      onTiming: (timing) => {
        onRetrievalTiming?.(timing);
        if (!logTiming) return;
        deps.services.logger.warn("search.retrieval", {
          error: false,
          ...timing,
        });
      },
    });
  } catch (error) {
    if (logTiming) {
      deps.services.logger.warn("search.retrieval", {
        error: true,
        selectedBackend,
        totalMs: Date.now() - startedAt,
      });
    }
    throw error;
  }
};

/** `signal` stops each request of this storage. Give it only for reads. */
export const getRequestScopedPageInteractionsStorage = (
  deps: FunctionHandlerDeps,
  signal?: AbortSignal,
): FunctionHandlerDeps["storage"]["pageInteractions"] => {
  const retrievalAuth = getDirectRpcAuthContext(deps);
  let authorizationHeader = getRequestAuthorizationHeader(deps.request);
  let apiKey = getRequestApiKey(deps.request);

  if (!authorizationHeader || !apiKey) {
    authorizationHeader = retrievalAuth.authorizationHeader;
    apiKey = retrievalAuth.apiKey;
  }

  const routing = getSearchRouting(deps);
  const clientFetch = routing.clientFetch(fetch, deps.services.logger);
  const userScopedDb = createClient<BackendDatabase>(
    routing.publicUrl,
    apiKey,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
      global: {
        fetch: signal
          ? (input, init) => clientFetch(input, { ...init, signal })
          : clientFetch,
        headers: {
          Authorization: authorizationHeader,
        },
      },
    },
  );
  return deps.searchRuntimeWorkflow.createScopedPageInteractionsStorage(
    deps,
    userScopedDb,
    (params) =>
      executeSearchRetrievalRpc(deps, {
        ...params,
        apiUrl: getSearchRouting(deps).restUrl,
        ...retrievalAuth,
      }),
  );
};
