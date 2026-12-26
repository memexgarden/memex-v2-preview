import { Effect } from "effect";
import type { AiExecutionsBackgroundRemoteInterface } from "@/features/ai-runtime/logic/types";
import {
  AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID,
  createProviderRuntimeModelSelectionValue,
} from "@app/common/features/ai-runtime/types";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";

export function configureGrokPlugin({
  aiExecutions,
  userId,
  source,
  signal,
}: {
  aiExecutions: AiExecutionsBackgroundRemoteInterface;
  userId: string;
  source: "onboarding" | "dashboard-ask";
  signal: AbortSignal;
}) {
  return Effect.gen(function* () {
    const execution = yield* Effect.uninterruptible(
      Effect.tryPromise({
        try: () =>
          aiExecutions.startExecution({
            version: 1,
            executionId: generateUUID(),
            userId,
            taskKind: "chat",
            input: {
              type: "text",
              text: "Set up this Grok cloud agent for Memex. Verify the attached Memex MCP by calling its read tool with the path library, and check the actions for searching saved knowledge, saving or indexing a public URL, and retrieving data for an exact URL. Confirm those actions are available and report what was configured.",
            },
            instructionProfile: {
              id: "memex_agent_plugin_install",
              version: "1",
              instructions:
                "Configure the Grok cloud runtime for Memex MCP access. Complete the verification autonomously and report what was configured.",
            },
            sourcePackets: [],
            workspace: { files: [] },
            toolPolicy: { approval: "writes_and_external" },
            mcpPolicy: {
              memexGatewayEnabled: true,
              servers: [],
            },
            resultContract: { type: "text" },
            metadata: {
              model: createProviderRuntimeModelSelectionValue(
                "grok",
                AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID,
              ),
              source:
                source === "onboarding"
                  ? "get-started-agent-plugin"
                  : "dashboard-ask-agent-plugin",
              agentPlugin: "grok",
            },
          }),
        catch: (error) => error,
      }),
    );
    if (signal.aborted || execution.status === "completed") return;
    const stream = aiExecutions.streamExecution(
      execution.id,
      {},
      { signal, timeoutMs: 0 },
    );
    yield* Effect.gen(function* () {
      while (!signal.aborted) {
        const event = yield* Effect.tryPromise({
          try: () => stream.next(),
          catch: (error) => error,
        });
        if (event.done)
          return yield* Effect.fail(
            new Error("Grok plugin setup ended before verification completed."),
          );
        if (event.value.type === "error")
          return yield* Effect.fail(new Error(event.value.error.message));
        if (event.value.type === "completed") return;
      }
    }).pipe(
      Effect.ensuring(
        Effect.promise(async () => {
          await stream.return?.();
        }),
      ),
    );
  });
}
