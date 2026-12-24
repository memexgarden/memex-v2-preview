import { Effect } from "effect";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  AiRuntimeConnection,
  AiRuntimeModel,
} from "@app/common/features/ai-runtime/types";
import { restoreNativeHomeBundle } from "../../core/utils/native-home-bundle";
import {
  listClaudeApiModels,
  listClaudeSubscriptionModels,
} from "./claude-model-discovery";
import { listCodexModels } from "./codex-model-discovery";
import { listCompatibleApiModels } from "./compatible-api-model-discovery";
import { listGrokModels } from "./grok-model-discovery";
import { listKimiSubscriptionModels } from "./kimi-model-discovery";
import { listMuseModels } from "./muse-model-discovery";
import type { ProcessExecutor } from "../../provider-execution/types";

interface ProviderCommands {
  codex: string;
  claude: string;
  grok: string;
  muse: string;
  kimi: string;
  qwen: string;
}

interface ListModelsParams {
  connection: AiRuntimeConnection;
  credential: string;
  onNativeHomeUpdated?: (nativeHome: string) => Promise<void>;
  nativeHome?: string;
  signal?: AbortSignal;
}

export class ProviderModelCatalog {
  constructor(
    private readonly processes: ProcessExecutor,
    private readonly commands: ProviderCommands,
  ) {}

  async list(params: ListModelsParams): Promise<AiRuntimeModel[]> {
    try {
      return await runRuntimeEffect(this.listInHome(params), {
        signal: params.signal,
      });
    } catch (error) {
      params.signal?.throwIfAborted();
      throw error;
    }
  }

  private listInHome(
    params: ListModelsParams,
  ): Effect.Effect<AiRuntimeModel[], unknown> {
    const { connection, onNativeHomeUpdated } = params;
    return Effect.uninterruptibleMask((restore) =>
      Effect.gen({ self: this }, function* () {
        if (connection.status !== "connected") {
          return yield* Effect.fail(
            new Error("Runtime connection is not connected"),
          );
        }
        if (
          connection.authMode === "subscription" &&
          (connection.provider === "codex" ||
            connection.provider === "claude" ||
            connection.provider === "muse") &&
          !params.nativeHome
        ) {
          return yield* Effect.fail(
            new Error(
              "Subscription model discovery requires the credential owner",
            ),
          );
        }
        const nativeHome =
          params.nativeHome ??
          (yield* Effect.tryPromise({
            try: () => mkdtemp(join(tmpdir(), "memex-provider-models-")),
            catch: (error) => error,
          }));
        const models = yield* Effect.exit(
          Effect.gen({ self: this }, function* () {
            if (connection.authMode === "subscription" && !params.nativeHome) {
              yield* Effect.tryPromise({
                try: () =>
                  restoreNativeHomeBundle(params.credential, nativeHome),
                catch: (error) => error,
              });
            }
            return yield* restore(this.discover(params, nativeHome));
          }),
        );
        // A refreshed login must be saved, also after a failed discovery.
        yield* Effect.tryPromise({
          try: async () => onNativeHomeUpdated?.(nativeHome),
          catch: (error) => error,
        }).pipe(
          Effect.ensuring(
            params.nativeHome
              ? Effect.void
              : Effect.promise(() =>
                  rm(nativeHome, { recursive: true, force: true }),
                ),
          ),
        );
        return yield* models;
      }),
    );
  }

  private discover(
    params: ListModelsParams,
    nativeHome: string,
  ): Effect.Effect<AiRuntimeModel[], unknown> {
    const { connection, credential, signal } = params;
    const { processes, commands } = this;
    const usesApiKey = connection.authMode === "api_key";
    const account = { processes, connection, credential, nativeHome, signal };
    switch (connection.provider) {
      case "codex":
        return listCodexModels({ ...account, command: commands.codex });
      case "grok":
        return listGrokModels({ ...account, command: commands.grok });
      case "muse":
        return listMuseModels({ ...account, command: commands.muse });
      case "kimi":
        return usesApiKey
          ? listCompatibleApiModels("kimi", credential, signal)
          : listKimiSubscriptionModels({
              processes,
              command: commands.kimi,
              nativeHome,
              signal,
            });
      case "openrouter":
        return Effect.fail(
          new Error(
            "OpenRouter models come from the shared openrouter_models catalog",
          ),
        );
      case "qwen":
        return usesApiKey
          ? listCompatibleApiModels("qwen", credential, signal)
          : Effect.fail(new Error("Qwen does not support subscription login"));
      default:
        return usesApiKey
          ? listClaudeApiModels(credential, signal)
          : listClaudeSubscriptionModels({
              processes,
              command: commands.claude,
              nativeHome,
              signal,
            });
    }
  }
}
