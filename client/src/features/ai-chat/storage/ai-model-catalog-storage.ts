import { Effect } from "effect";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import type { OpenRouterModelSummary } from "@app/common/features/ai-chat/types";
import type { CommonStorageModuleDeps } from "@app/common/features/core/database/types";

interface CatalogOptions {
  modelIds?: string[];
  /** Only models that support tool calls, as AI chat requires. */
  requireTools?: boolean;
}

export interface AIModelCatalogStorageInterface {
  listAvailableOpenRouterModels(
    options?: CatalogOptions,
  ): Effect.Effect<OpenRouterModelSummary[], Error>;
}

type OpenRouterModelCatalogRpcRow =
  CommonDatabase["public"]["Functions"]["list_available_openrouter_models"]["Returns"][number];

export class AIModelCatalogStorage implements AIModelCatalogStorageInterface {
  constructor(
    private readonly deps: Pick<CommonStorageModuleDeps, "storage">,
  ) {}

  listAvailableOpenRouterModels(
    options?: CatalogOptions,
  ): Effect.Effect<OpenRouterModelSummary[], Error> {
    const modelIds = options?.modelIds ?? [];
    const functionName =
      modelIds.length > 0
        ? "get_openrouter_models_by_ids"
        : "list_available_openrouter_models";
    const toolFilter = options?.requireTools ? { p_require_tools: true } : {};
    const catalogError = (error: unknown) =>
      createModelCatalogRpcError(error, functionName);
    return Effect.gen({ self: this }, function* () {
      const { data, error } = yield* Effect.tryPromise({
        try: (signal) => {
          const query =
            modelIds.length > 0
              ? this.deps.storage.rpc("get_openrouter_models_by_ids", {
                  p_model_ids: modelIds,
                  ...toolFilter,
                })
              : this.deps.storage.rpc(
                  "list_available_openrouter_models",
                  toolFilter,
                );
          return query.abortSignal(signal);
        },
        catch: catalogError,
      });
      if (error) return yield* Effect.fail(catalogError(error));
      return data.map(mapOpenRouterModelCatalogRow);
    });
  }
}

function createModelCatalogRpcError(
  error: unknown,
  functionName: string,
): Error {
  if (error instanceof Error) {
    return error;
  }

  const errorRecord =
    error != null && typeof error === "object"
      ? (error as Record<string, unknown>)
      : null;
  const messageParts = [
    errorRecord?.message,
    errorRecord?.details,
    errorRecord?.hint,
    errorRecord?.code != null
      ? `Database error code: ${String(errorRecord.code)}`
      : null,
  ].filter(
    (messagePart): messagePart is string =>
      typeof messagePart === "string" && messagePart.trim().length > 0,
  );

  return new Error(
    messageParts.length > 0
      ? messageParts.join(" ")
      : `Failed to fetch OpenRouter models via ${functionName}.`,
    { cause: error },
  );
}

function mapOpenRouterModelCatalogRow(
  row: OpenRouterModelCatalogRpcRow,
): OpenRouterModelSummary {
  return {
    id: row.id,
    provider: row.provider,
    name: row.name,
    inputPricePerMillion: row.input_price_per_million,
    outputPricePerMillion: row.output_price_per_million,
    supportsThinking: row.supports_thinking,
    supportsTools: row.supports_tools,
    contextWindowTokens: row.context_window_tokens ?? undefined,
    releaseDateUnixSeconds: row.release_date_unix_seconds ?? undefined,
    benchmarkElo: row.benchmark_elo ?? undefined,
    popularityRank: row.popularity_rank ?? undefined,
    inputModalities: row.input_modalities,
    outputModalities: row.output_modalities,
    refreshedAt: row.refreshed_at,
  };
}
