import type { Effect } from "effect";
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

export class ProviderModelCatalog {
  constructor(
    private readonly processes: ProcessExecutor,
    private readonly commands: ProviderCommands,
  ) {}

  async list(params: {
    connection: AiRuntimeConnection;
    credential: string;
    onNativeHomeUpdated?: (nativeHome: string) => Promise<void>;
    nativeHome?: string;
    signal?: AbortSignal;
  }): Promise<AiRuntimeModel[]> {
    if (params.connection.status !== "connected") {
      throw new Error("Runtime connection is not connected");
    }
    if (
      params.connection.authMode === "subscription" &&
      (params.connection.provider === "codex" ||
        params.connection.provider === "claude" ||
        params.connection.provider === "muse") &&
      !params.nativeHome
    ) {
      throw new Error(
        "Subscription model discovery requires the credential owner",
      );
    }

    const run = async (work: Effect.Effect<AiRuntimeModel[], unknown>) => {
      params.signal?.throwIfAborted();
      try {
        return await runRuntimeEffect(work, { signal: params.signal });
      } catch (error) {
        params.signal?.throwIfAborted();
        throw error;
      }
    };
    const nativeHome =
      params.nativeHome ??
      (await mkdtemp(join(tmpdir(), "memex-provider-models-")));
    try {
      if (params.connection.authMode === "subscription" && !params.nativeHome) {
        await restoreNativeHomeBundle(params.credential, nativeHome);
      }

      if (params.connection.provider === "codex") {
        return await run(
          listCodexModels({
            processes: this.processes,
            command: this.commands.codex,
            connection: params.connection,
            credential: params.credential,
            nativeHome,
            signal: params.signal,
          }),
        );
      }
      if (params.connection.provider === "grok") {
        return await run(
          listGrokModels({
            processes: this.processes,
            command: this.commands.grok,
            connection: params.connection,
            credential: params.credential,
            nativeHome,
            signal: params.signal,
          }),
        );
      }
      if (params.connection.provider === "muse") {
        return await run(
          listMuseModels({
            processes: this.processes,
            command: this.commands.muse,
            connection: params.connection,
            credential: params.credential,
            nativeHome,
            signal: params.signal,
          }),
        );
      }
      if (params.connection.provider === "kimi") {
        if (params.connection.authMode === "api_key") {
          return await run(
            listCompatibleApiModels("kimi", params.credential, params.signal),
          );
        }

        return await run(
          listKimiSubscriptionModels({
            processes: this.processes,
            command: this.commands.kimi,
            nativeHome,
            signal: params.signal,
          }),
        );
      }
      if (params.connection.provider === "openrouter") {
        throw new Error(
          "OpenRouter models come from the shared openrouter_models catalog",
        );
      }
      if (params.connection.provider === "qwen") {
        if (params.connection.authMode !== "api_key") {
          throw new Error("Qwen does not support subscription login");
        }
        return await run(
          listCompatibleApiModels("qwen", params.credential, params.signal),
        );
      }
      if (params.connection.authMode === "api_key") {
        return await run(listClaudeApiModels(params.credential, params.signal));
      }

      return await run(
        listClaudeSubscriptionModels({
          processes: this.processes,
          command: this.commands.claude,
          nativeHome,
          signal: params.signal,
        }),
      );
    } finally {
      try {
        await params.onNativeHomeUpdated?.(nativeHome);
      } finally {
        if (!params.nativeHome)
          await rm(nativeHome, { recursive: true, force: true });
      }
    }
  }
}
