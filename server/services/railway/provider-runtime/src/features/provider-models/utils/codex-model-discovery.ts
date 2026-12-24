import { Effect } from "effect";
import type {
  AiRuntimeConnection,
  AiRuntimeModel,
} from "@app/common/features/ai-runtime/types";
import { readProcessOutput } from "../../core/utils/process-output";
import {
  asString,
  fetchModelCatalog,
  discoverWithProcess,
  stripAnsi,
} from "./model-discovery-process";
import { asRecord, type JsonRecord } from "./provider-model-catalog-helpers";
import type {
  ProcessExecutor,
  RuntimeProcessHandle,
} from "../../provider-execution/types";

export function listCodexModels(params: {
  processes: ProcessExecutor;
  command: string;
  connection: AiRuntimeConnection;
  credential: string;
  nativeHome: string;
  signal?: AbortSignal;
}): Effect.Effect<AiRuntimeModel[], unknown> {
  return Effect.gen(function* () {
    let apiModels: Set<string> | undefined;
    if (params.connection.authMode === "api_key") {
      const body = yield* fetchModelCatalog({
        url: "https://api.openai.com/v1/models",
        headers: { Authorization: `Bearer ${params.credential}` },
        signal: params.signal,
        rejection: (response) =>
          `OpenAI model catalog returned HTTP ${response.status}`,
      });
      const choices = asRecord(body).data;
      if (!Array.isArray(choices))
        return yield* Effect.fail(
          new Error("OpenAI returned an invalid account model catalog"),
        );
      apiModels = new Set(
        choices.flatMap((entry) => {
          const id = asString(asRecord(entry).id);
          return id ? [id] : [];
        }),
      );
    }
    const models = yield* discoverWithProcess({
      processes: params.processes,
      spec: {
        command: params.command,
        signal: params.signal,
        args: ["app-server"],
        cwd: params.nativeHome,
        env: { CODEX_HOME: params.nativeHome },
        secretEnv:
          params.connection.authMode === "api_key"
            ? { OPENAI_API_KEY: params.credential }
            : undefined,
        initialMessages: [
          {
            jsonrpc: "2.0",
            id: "initialize-model-catalog",
            method: "initialize",
            params: {
              clientInfo: {
                name: "memex-provider-runtime",
                version: "0.0.1",
              },
            },
          },
        ],
      },
      read: readCodexModels,
    });
    // Subscription availability comes from the authenticated native client.
    return apiModels
      ? models.filter((model) => apiModels.has(model.id))
      : models;
  });
}

function readCodexModels(
  handle: RuntimeProcessHandle,
): Effect.Effect<AiRuntimeModel[], unknown> {
  return Effect.gen(function* () {
    let stderr = "";
    const models: AiRuntimeModel[] = [];
    const cursors = new Set<string>();
    const catalog = yield* readProcessOutput(
      handle,
      (output): AiRuntimeModel[] | undefined => {
        if (output.channel === "stderr") {
          stderr = `${stderr}\n${stripAnsi(output.line)}`.trim();
          return undefined;
        }

        let frame: JsonRecord;
        try {
          frame = asRecord(JSON.parse(output.line));
        } catch {
          return undefined;
        }

        if (frame.id === "initialize-model-catalog") {
          handle.write({ jsonrpc: "2.0", method: "initialized" });
          handle.write({
            jsonrpc: "2.0",
            id: "list-models",
            method: "model/list",
            params: { limit: 100, includeHidden: false },
          });
          return undefined;
        }

        if (frame.id !== "list-models") return undefined;
        const error = asRecord(frame.error);
        const errorMessage = asString(error.message);
        if (errorMessage) throw new Error(errorMessage);

        const data = asRecord(frame.result).data;
        if (!Array.isArray(data))
          throw new Error("Codex returned an invalid model catalog");
        models.push(
          ...data.flatMap((entry): AiRuntimeModel[] => {
            const model = asRecord(entry);
            const id = asString(model.model) ?? asString(model.id);
            if (!id || model.hidden === true) return [];
            const reasoningEfforts = Array.isArray(
              model.supportedReasoningEfforts,
            )
              ? model.supportedReasoningEfforts
              : [];
            const efforts = reasoningEfforts.flatMap((value) => {
              const effort =
                typeof value === "string"
                  ? value
                  : asString(asRecord(value).reasoningEffort);
              return effort ? [effort] : [];
            });
            const fastServiceTier = Array.isArray(model.serviceTiers)
              ? model.serviceTiers
                  .map(asRecord)
                  .find((tier) => asString(tier.name)?.toLowerCase() === "fast")
                  ?.id
              : undefined;
            return [
              {
                id,
                name: asString(model.displayName) ?? asString(model.name) ?? id,
                provider: "codex",
                isDefault: model.isDefault === true,
                supportsThinking: reasoningEfforts.length > 0,
                metadata: {
                  supportedReasoningEfforts: efforts,
                  supportsNoThinking:
                    reasoningEfforts.length === 0 || efforts.includes("none"),
                  // Codex lists a model's speeds as service tiers.
                  supportsFastMode: typeof fastServiceTier === "string",
                  ...(typeof fastServiceTier === "string"
                    ? { fastServiceTier }
                    : {}),
                },
              },
            ];
          }),
        );
        const cursor = asString(asRecord(frame.result).nextCursor);
        if (!cursor) return models;
        if (cursors.has(cursor))
          throw new Error("Codex model catalog repeated a pagination cursor");
        cursors.add(cursor);
        handle.write({
          jsonrpc: "2.0",
          id: "list-models",
          method: "model/list",
          params: { limit: 100, includeHidden: false, cursor },
        });
        return undefined;
      },
    );

    if (catalog) return catalog;
    return yield* Effect.fail(
      new Error(stderr || "Codex model discovery ended without a response"),
    );
  });
}
