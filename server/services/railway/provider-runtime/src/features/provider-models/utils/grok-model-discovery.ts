import { Effect } from "effect";
import type {
  AiRuntimeConnection,
  AiRuntimeModel,
} from "@app/common/features/ai-runtime/types";
import { readProcessOutput } from "../../core/utils/process-output";
import {
  asString,
  discoverWithProcess,
  stripAnsi,
} from "./model-discovery-process";
import { asRecord } from "./provider-model-catalog-helpers";
import type {
  ProcessExecutor,
  RuntimeProcessHandle,
} from "../../provider-execution/types";

export function listGrokModels(params: {
  processes: ProcessExecutor;
  command: string;
  connection: AiRuntimeConnection;
  credential: string;
  nativeHome: string;
  signal?: AbortSignal;
}): Effect.Effect<AiRuntimeModel[], unknown> {
  return Effect.gen(function* () {
    const output = yield* discoverWithProcess({
      processes: params.processes,
      spec: {
        command: params.command,
        signal: params.signal,
        args: ["models"],
        cwd: params.nativeHome,
        env: { GROK_HOME: params.nativeHome },
        secretEnv:
          params.connection.authMode === "api_key"
            ? { XAI_API_KEY: params.credential }
            : undefined,
      },
      read: collectProcessOutput,
    });
    const models = parseGrokModels(output);
    if (models.length === 0) {
      return yield* Effect.fail(
        new Error(output.trim() || "Grok returned no models for this account"),
      );
    }
    return models;
  });
}

function collectProcessOutput(
  handle: RuntimeProcessHandle,
): Effect.Effect<string, unknown> {
  return Effect.gen(function* () {
    const lines: string[] = [];
    yield* readProcessOutput(handle, (output) => {
      lines.push(stripAnsi(output.line));
      return undefined;
    });
    const exit = yield* Effect.tryPromise({
      try: () => handle.wait(),
      catch: (error) => error,
    });
    if (exit.code !== 0) {
      return yield* Effect.fail(
        new Error(lines.join("\n") || "Provider command failed"),
      );
    }
    return lines.join("\n");
  });
}

function parseGrokModels(output: string): AiRuntimeModel[] {
  const ids = new Set<string>();
  try {
    const parsed = JSON.parse(output) as unknown;
    const candidates = Array.isArray(parsed) ? parsed : asRecord(parsed).models;
    if (Array.isArray(candidates)) {
      for (const candidate of candidates) {
        const id =
          typeof candidate === "string"
            ? candidate
            : asString(asRecord(candidate).id);
        if (id?.startsWith("grok-")) ids.add(id);
      }
    }
  } catch {
    for (const line of output.split("\n")) {
      const match = stripAnsi(line).match(/\b(grok-[\w.-]+)\b/i);
      if (match?.[1]) ids.add(match[1]);
    }
  }
  return Array.from(ids).map((id, index) => ({
    id,
    name: id,
    provider: "grok" as const,
    isDefault: index === 0,
    supportsThinking: true,
    // `grok models` reports no speed options.
    metadata: { supportsFastMode: false },
  }));
}
