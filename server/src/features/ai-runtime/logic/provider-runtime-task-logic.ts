import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import {
  AI_EXECUTION_SOURCE_EFFECTS_PROTOCOL_VERSION,
  type AiExecutionEvent,
} from "@app/common/features/ai-runtime/services/types";
import { AIProviderConnectionRequiredError } from "@app/common/features/core/utils/ai-connection-errors";
import {
  AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID,
  createProviderRuntimeModelSelectionValue,
  parseProviderRuntimeModelSelectionValue,
} from "@app/common/features/ai-runtime/types";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import type { BackendServicesModules } from "../../core/types";
import { drainAiExecutionStream } from "@app/common/features/ai-runtime/utils/drain-ai-execution-stream";
import type {
  ProviderRuntimeTaskInput,
  ProviderRuntimeTaskResult,
} from "../types";

interface ProviderRuntimeTaskLogicDeps {
  services: Pick<BackendServicesModules, "providerRuntime">;
}

/** Leaves the events of a run, which cancels a run that has not ended. */
function leaveEvents(
  events: AsyncIterable<AiExecutionEvent>,
): Effect.Effect<void> {
  return Effect.tryPromise(async () => {
    await events[Symbol.asyncIterator]().return?.();
  }).pipe(Effect.ignore);
}

export class ProviderRuntimeTaskLogic extends Logic<
  ProviderRuntimeTaskLogicDeps,
  Record<string, never>
> {
  constructor(deps: ProviderRuntimeTaskLogicDeps) {
    super({ deps, initialState: {} });
  }

  /**
   * Executes an AI feature through the user's connected provider. Connection
   * selection is owned by provider-runtime so feature code remains provider
   * agnostic. Provider/auth/quota failures are surfaced and never fall back to a
   * Memex-funded model.
   */
  executeProviderRuntimeTask(
    params: ProviderRuntimeTaskInput,
  ): Effect.Effect<ProviderRuntimeTaskResult, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { providerRuntime } = this.deps.services;
      if (!providerRuntime) {
        return yield* Effect.fail(
          new Error("Provider runtime service is not configured"),
        );
      }
      const connectionId = params.connectionId?.trim() || undefined;
      let metadata = params.metadata;
      if (params.requiredProvider) {
        metadata = {
          ...metadata,
          model: createProviderRuntimeModelSelectionValue(
            params.requiredProvider,
            typeof metadata?.model === "string"
              ? (parseProviderRuntimeModelSelectionValue(metadata.model)
                  ?.modelId ?? metadata.model)
              : AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID,
          ),
        };
      }

      const executionId = generateUUID();
      const start = Effect.tryPromise({
        try: (signal) =>
          providerRuntime.executeTaskForUser({
            userId: params.userId,
            userJwt: params.userJwt,
            signal,
            request: {
              version: 1,
              sourceEffectsProtocolVersion:
                AI_EXECUTION_SOURCE_EFFECTS_PROTOCOL_VERSION,
              executionId,
              userId: params.userId,
              ...(!params.requiredProvider && connectionId
                ? { connectionId }
                : {}),
              taskKind: params.taskKind,
              input: { type: "text", text: params.input },
              instructionProfile: params.instructionProfile,
              sourcePackets: params.sourcePackets ?? [],
              workspace: { files: [] },
              toolPolicy:
                params.toolPolicy ??
                ({ approval: "never", deniedToolNames: ["*"] } as const),
              mcpPolicy: { memexGatewayEnabled: false, servers: [] },
              resultContract: params.resultContract ?? { type: "text" },
              metadata,
            },
          }),
        catch: (error) => error,
      });
      // The signal of the start ends with the start. A stop after that, also one
      // before the first read, leaves the events.
      const result = yield* Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const events = yield* restore(start);
          return yield* restore(
            Effect.tryPromise({
              try: () => drainAiExecutionStream(events),
              catch: (error) => error,
            }),
          ).pipe(Effect.onInterrupt(() => leaveEvents(events)));
        }),
      );
      if (result.error) {
        if (
          result.error.code === "authentication_required" ||
          result.error.code === "credentials_invalid"
        ) {
          return yield* Effect.fail(
            new AIProviderConnectionRequiredError(result.error.message),
          );
        }
        return yield* Effect.fail(new Error(result.error.message));
      }
      if (result.blockedStatus) {
        return yield* Effect.fail(
          new Error(
            `Provider-native ${params.taskKind} paused in ${result.blockedStatus}`,
          ),
        );
      }
      if (result.status !== "completed" || !result.result) {
        return yield* Effect.fail(
          new Error(`Provider-native ${params.taskKind} did not complete`),
        );
      }
      if (
        (params.resultContract?.type ?? "text") === "text" &&
        !result.outputText?.trim()
      ) {
        return yield* Effect.fail(
          new Error(
            `Provider-native ${params.taskKind} returned an empty text result`,
          ),
        );
      }

      return {
        executionId,
        outputText: result.outputText,
        structuredResult: result.structuredResult,
      };
    });
  }
}
