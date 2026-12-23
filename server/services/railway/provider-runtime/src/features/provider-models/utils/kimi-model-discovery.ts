import type { Effect } from "effect";
import type { AiRuntimeModel } from "@app/common/features/ai-runtime/types";
import { asString, discoverWithProcess } from "./model-discovery-process";
import { asRecord, type JsonRecord } from "./provider-model-catalog-helpers";
import type {
  ProcessExecutor,
  RuntimeProcessHandle,
} from "../../provider-execution/types";

export function listKimiSubscriptionModels(params: {
  processes: ProcessExecutor;
  command: string;
  nativeHome: string;
  signal?: AbortSignal;
}): Effect.Effect<AiRuntimeModel[], unknown> {
  return discoverWithProcess({
    processes: params.processes,
    spec: {
      command: params.command,
      signal: params.signal,
      args: ["acp"],
      cwd: params.nativeHome,
      env: {
        KIMI_CODE_HOME: params.nativeHome,
        KIMI_DISABLE_TELEMETRY: "1",
        KIMI_CODE_NO_AUTO_UPDATE: "1",
      },
      initialMessages: [
        {
          jsonrpc: "2.0",
          id: "initialize-models",
          method: "initialize",
          params: {
            protocolVersion: 1,
            clientCapabilities: {},
            clientInfo: {
              name: "memex-provider-runtime",
              version: "0.0.1",
            },
          },
        },
      ],
    },
    read: (handle, signal) => readKimiModels(handle, params.nativeHome, signal),
  });
}

async function readKimiModels(
  handle: RuntimeProcessHandle,
  nativeHome: string,
  signal: AbortSignal,
): Promise<AiRuntimeModel[]> {
  for await (const output of handle.output) {
    signal.throwIfAborted();
    if (output.channel === "stderr") continue;
    let frame: JsonRecord;
    try {
      frame = asRecord(JSON.parse(output.line));
    } catch {
      continue;
    }
    const error = asString(asRecord(frame.error).message);
    if (error) throw new Error(error);
    if (frame.id === "initialize-models") {
      handle.write({
        jsonrpc: "2.0",
        id: "list-models",
        method: "session/new",
        params: { cwd: nativeHome, mcpServers: [] },
      });
      continue;
    }
    if (frame.id !== "list-models") continue;
    const result = asRecord(frame.result);
    const config = Array.isArray(result.configOptions)
      ? result.configOptions.map(asRecord)
      : [];
    const modelOption = config.find((entry) => entry.id === "model");
    const thinking = config.find((entry) => entry.id === "thinking");
    const thinkingOptions = Array.isArray(thinking?.options)
      ? thinking.options.map(asRecord)
      : [];
    const supportsNoThinking = thinkingOptions.some(
      (entry) => entry.value === "off",
    );
    const supportedReasoningEfforts = thinkingOptions.flatMap((entry) => {
      const value = asString(entry.value);
      return value ? [value === "off" ? "none" : value] : [];
    });
    const options = Array.isArray(modelOption?.options)
      ? modelOption.options.map(asRecord)
      : [];
    const models = options.flatMap((entry): AiRuntimeModel[] => {
      const id = asString(entry.value);
      if (!id) return [];
      return [
        {
          id,
          name: asString(entry.name) ?? id,
          provider: "kimi",
          isDefault: id === modelOption?.currentValue,
          supportsThinking: true,
          // Only the currently selected model's config is verified by this session.
          metadata:
            id === modelOption?.currentValue
              ? {
                  supportsNoThinking,
                  supportedReasoningEfforts,
                  supportsFastMode: false,
                }
              : { supportsFastMode: false },
        },
      ];
    });
    if (!models.length)
      throw new Error("Kimi returned no selectable account models");
    return models;
  }
  throw new Error("Kimi model discovery ended without a response");
}
