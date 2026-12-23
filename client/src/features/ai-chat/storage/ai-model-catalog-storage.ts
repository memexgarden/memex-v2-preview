import {
  readStorage,
  type StorageReadOptions,
} from "@app/common/features/core/storage/storage-read";
import type { OpenRouterModelSummary } from "@app/common/features/ai-chat/types";
import type { CommonStorageModuleDeps } from "@app/common/features/core/database/types";

export interface AIModelCatalogStorageInterface {
  listAvailableOpenRouterModels(
    options?: {
      modelIds?: string[];
      /** Only models that support tool calls, as AI chat requires. */
      requireTools?: boolean;
    },
    read?: StorageReadOptions,
  ): Promise<OpenRouterModelSummary[]>;
}

type OpenRouterModelCatalogRpcRow = {
  id: string;
  provider: string;
  name: string;
  input_price_per_million: number;
  output_price_per_million: number;
  supports_thinking: boolean;
  supports_tools: boolean;
  context_window_tokens: number | null;
  release_date_unix_seconds: number | null;
  benchmark_elo: number | null;
  popularity_rank: number | null;
  input_modalities: string[];
  output_modalities: string[];
  refreshed_at: string;
};

export class AIModelCatalogStorage implements AIModelCatalogStorageInterface {
  constructor(
    private readonly deps: Pick<CommonStorageModuleDeps, "storage">,
  ) {}

  async listAvailableOpenRouterModels(
    options?: {
      modelIds?: string[];
      requireTools?: boolean;
    },
    read?: StorageReadOptions,
  ): Promise<OpenRouterModelSummary[]> {
    read?.signal?.throwIfAborted();
    const modelIds = options?.modelIds ?? [];
    const functionName =
      modelIds.length > 0
        ? "get_openrouter_models_by_ids"
        : "list_available_openrouter_models";
    const toolFilter = options?.requireTools ? { p_require_tools: true } : {};
    const result =
      modelIds.length > 0
        ? await readStorage(read, () =>
            this.deps.storage.rpc("get_openrouter_models_by_ids", {
              p_model_ids: modelIds,
              ...toolFilter,
            }),
          )
        : await readStorage(read, () =>
            this.deps.storage.rpc(
              "list_available_openrouter_models",
              toolFilter,
            ),
          );

    if (result.error) {
      throw createModelCatalogRpcError(result.error, functionName);
    }

    return ((result.data ?? []) as OpenRouterModelCatalogRpcRow[]).map(
      mapOpenRouterModelCatalogRow,
    );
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
