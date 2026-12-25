import type { SupabaseClient } from "@supabase/supabase-js";
import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import type {
  AiRuntimeProvider,
  AiIqCatalog,
} from "@app/common/features/ai-runtime/types";
import { parseAiIqCatalog } from "@app/common/features/core/utils/ai/ai-iq-catalog";

export const MODEL_PRICING_URL = "https://openrouter.ai/api/v1/models";

const PAGE_SIZE = 500;

export interface ModelPrice {
  id: string;
  provider: AiRuntimeProvider;
  modelId: string;
  inputPerMillion?: number;
  outputPerMillion?: number;
  contextLength: number;
  createdAt: number;
  supportsNoThinking?: boolean;
  supportedReasoningEfforts: string[];
  isAvailable: boolean;
  expirationDate: string | null;
}

interface ProviderModelCatalogStorageDeps {
  db: SupabaseClient;
}

/**
 * Reads the shared OpenRouter and AI IQ catalogs. Both stay empty until
 * someone connects OpenRouter, because only that fills them.
 */
export class ProviderModelCatalogStorage {
  constructor(private readonly deps: ProviderModelCatalogStorageDeps) {}

  readCapabilities(
    signal: AbortSignal,
  ): Effect.Effect<AiIqCatalog | null, unknown> {
    return attempt(async () => {
      const { data, error } = await this.deps.db
        .from("ai_model_capability_catalogs")
        .select("catalog")
        .eq("source", "ai_iq")
        .abortSignal(signal)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data && parseAiIqCatalog(data.catalog);
    });
  }

  /** The backend uses the same two conditions before it fills the catalogs. */
  isFilled(): Effect.Effect<boolean, unknown> {
    return attempt(async (signal) => {
      const [capabilities, models] = await Promise.all([
        this.deps.db
          .from("ai_model_capability_catalogs")
          .select("source")
          .eq("source", "ai_iq")
          .abortSignal(signal),
        this.deps.db
          .from("openrouter_models")
          .select("id")
          .eq("is_available", true)
          .limit(1)
          .abortSignal(signal),
      ]);
      const error = capabilities.error ?? models.error;
      if (error) throw new Error(error.message);
      return Boolean(capabilities.data?.length && models.data?.length);
    });
  }

  listPriceRows(
    signal: AbortSignal,
  ): Effect.Effect<Record<string, unknown>[], unknown> {
    return Effect.gen({ self: this }, function* () {
      const rows: Record<string, unknown>[] = [];
      while (true) {
        const page = yield* attempt(async () => {
          const { data, error } = await this.deps.db
            .from("openrouter_models")
            .select(
              "id,input_price_per_million,output_price_per_million,context_window_tokens,release_date_unix_seconds,input_modalities,output_modalities,is_available,reasoning:raw_metadata->reasoning,supported_parameters:raw_metadata->supported_parameters,expiration_date:raw_metadata->>expiration_date",
            )
            .order("id", { ascending: true })
            .range(rows.length, rows.length + PAGE_SIZE - 1)
            .abortSignal(signal);
          if (error) throw new Error(error.message);
          return data;
        });
        rows.push(...page);
        if (page.length < PAGE_SIZE) return rows;
      }
    });
  }

  listOpenRouterModelRows(params: {
    modelIds: string[];
    isAvailable: boolean;
    supportsTools: boolean;
  }): Effect.Effect<Record<string, unknown>[], unknown> {
    return attempt(async (signal) => {
      const { data, error } = await this.deps.db
        .from("openrouter_models")
        .select(
          "id,name,context_window_tokens,supports_thinking,reasoning:raw_metadata->reasoning,supported_parameters:raw_metadata->supported_parameters",
        )
        .in("id", params.modelIds)
        .eq("is_available", params.isAvailable)
        .eq("supports_tools", params.supportsTools)
        .abortSignal(signal);
      if (error) throw new Error(error.message);
      return data ?? [];
    });
  }
}
