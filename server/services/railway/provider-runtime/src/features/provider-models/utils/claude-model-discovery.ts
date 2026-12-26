import { Effect } from "effect";
import type { AiRuntimeModel } from "@app/common/features/ai-runtime/types";
import { AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID } from "@app/common/features/ai-runtime/types";
import { readProcessOutput } from "../../core/utils/process-output";
import {
  asString,
  fetchModelCatalog,
  discoverWithProcess,
  stripAnsi,
} from "./model-discovery-process";
import {
  asRecord,
  CLAUDE_ACCOUNT_FAST_MODE_BLOCKERS,
  type JsonRecord,
} from "./provider-model-catalog-helpers";
import type {
  ProcessExecutor,
  RuntimeProcessHandle,
} from "../../provider-execution/types";

export function listClaudeApiModels(
  credential: string,
  signal?: AbortSignal,
): Effect.Effect<AiRuntimeModel[], unknown> {
  return Effect.gen(function* () {
    const body = yield* fetchModelCatalog({
      url: "https://api.anthropic.com/v1/models?limit=1000",
      headers: { "x-api-key": credential, "anthropic-version": "2023-06-01" },
      signal,
      rejection: () => "Anthropic rejected the model catalog request",
    });
    const data = asRecord(body).data;
    if (!Array.isArray(data))
      return yield* Effect.fail(
        new Error("Anthropic returned an invalid model catalog"),
      );
    return data.flatMap((entry, index): AiRuntimeModel[] => {
      const model = asRecord(entry);
      const id = asString(model.id);
      if (!id) return [];
      return [
        {
          id,
          name: asString(model.display_name) ?? id,
          provider: "claude",
          isDefault: index === 0,
          supportsThinking: true,
          // The Models API does not report fast mode.
          metadata: { supportsFastMode: false },
        },
      ];
    });
  });
}

export function listClaudeSubscriptionModels(params: {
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
      args: [
        "--print",
        "--verbose",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        // Without this opt-in Claude reports fast mode as unavailable
        // to SDK clients, hiding whether the account can use it.
        "--settings",
        JSON.stringify({ fastMode: true }),
      ],
      cwd: params.nativeHome,
      env: {
        CLAUDE_CONFIG_DIR: params.nativeHome,
        CLAUDE_CODE_NO_AUTO_UPDATE: "1",
      },
      initialMessages: [
        {
          type: "control_request",
          request_id: "list-models",
          request: { subtype: "initialize" },
        },
      ],
    },
    read: readClaudeSubscriptionModels,
  });
}

function readClaudeSubscriptionModels(
  handle: RuntimeProcessHandle,
): Effect.Effect<AiRuntimeModel[], unknown> {
  return Effect.gen(function* () {
    let stderr = "";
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
        if (frame.type !== "control_response") return undefined;

        const response = asRecord(frame.response);
        if (response.request_id !== "list-models") return undefined;
        if (response.subtype === "error") {
          const error = asRecord(response.error);
          throw new Error(
            asString(error.message) ??
              asString(response.error) ??
              "Claude model discovery failed",
          );
        }

        const initialize = asRecord(response.response);
        const models = initialize.models;
        if (!Array.isArray(models))
          throw new Error("Claude returned an invalid model catalog");
        const fastModeDisabledReason = asString(
          initialize.fast_mode_disabled_reason,
        );
        const accountFastModeBlocker =
          fastModeDisabledReason &&
          CLAUDE_ACCOUNT_FAST_MODE_BLOCKERS.has(fastModeDisabledReason)
            ? fastModeDisabledReason
            : undefined;
        return models.flatMap((entry): AiRuntimeModel[] => {
          const model = asRecord(entry);
          const value = asString(model.value);
          if (!value) return [];
          const isDefault = value === "default";
          const resolvedModel = asString(model.resolvedModel);
          return [
            {
              id: isDefault ? AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID : value,
              name: isDefault
                ? `Claude account default${resolvedModel ? ` (${resolvedModel})` : ""}`
                : (asString(model.displayName) ?? resolvedModel ?? value),
              provider: "claude",
              isDefault,
              usesProviderAccountDefault: isDefault,
              supportsThinking:
                model.supportsEffort === true ||
                model.supportsAdaptiveThinking === true,
              metadata: {
                ...(resolvedModel ? { canonicalModelId: resolvedModel } : {}),
                supportsFastMode:
                  model.supportsFastMode === true && !accountFastModeBlocker,
                ...(model.supportsFastMode === true && accountFastModeBlocker
                  ? {
                      fastModeUnavailableReason: accountFastModeBlocker,
                    }
                  : {}),
              },
            },
          ];
        });
      },
    );

    if (catalog) return catalog;
    return yield* Effect.fail(
      new Error(stderr || "Claude model discovery ended without a response"),
    );
  });
}
