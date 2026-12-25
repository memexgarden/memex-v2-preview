import { Effect } from "effect";
import type { ProviderOwnedChatSourcePreparationOutput } from "@app/common/features/ai-chat/types";
import type {
  AiExecution,
  AiExecutionStartRequest,
} from "@app/common/features/ai-runtime/services/types";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { createMemexSourcePackets } from "@app/common/features/core/utils/ai/memex-source-packets";
import type {
  ProviderRuntimeChatStart,
  ProviderRuntimeChatStarted,
} from "./types";

type ChatStartInput = Pick<ProviderRuntimeChatStart, "execution"> & {
  prepareReferences(): Promise<ProviderOwnedChatSourcePreparationOutput>;
};

interface ProviderRuntimeChatStartPluginDeps {
  /** Fails when this account is not the signed-in one. */
  requireAccount(userId: string): Effect.Effect<void, unknown>;
  startExecution(request: AiExecutionStartRequest): Promise<AiExecution>;
  onFailure(executionId: string, error: unknown): void;
}

/**
 * Prepares the references of a message and starts its run. The background owns
 * both, so that a closed view or tab does not lose the message.
 */
export class ProviderRuntimeChatStartPlugin extends LogicPlugin<
  ProviderRuntimeChatStartPluginDeps,
  Record<string, never>
> {
  private readonly pending = new Map<
    string,
    Promise<ProviderRuntimeChatStarted | null>
  >();
  private readonly stopped = new Set<string>();

  constructor(deps: ProviderRuntimeChatStartPluginDeps) {
    super({ deps, initialState: {} });
  }

  /** Gives null for a message that the user stopped during its preparation. */
  start(input: ChatStartInput): Promise<ProviderRuntimeChatStarted | null> {
    const { executionId } = input.execution;
    const running = this.pending.get(executionId);
    if (running) return running;
    const { onFailure } = this.deps;
    const started = runBoundaryEffect(
      this.prepareAndStart(input).pipe(
        // A closed view cannot report the failure.
        Effect.tapError((error) =>
          Effect.sync(() => onFailure(executionId, error)),
        ),
      ),
    ).finally(() => {
      this.pending.delete(executionId);
      this.stopped.delete(executionId);
    });
    this.pending.set(executionId, started);
    return started;
  }

  /** Has no effect after the start. The view then cancels the run itself. */
  stop(executionId: string): void {
    if (this.pending.has(executionId)) this.stopped.add(executionId);
  }

  private prepareAndStart({
    prepareReferences,
    execution,
  }: ChatStartInput): Effect.Effect<
    ProviderRuntimeChatStarted | null,
    unknown
  > {
    const { userId, executionId, metadata } = execution;
    const { signal } = this;
    return Effect.gen({ self: this }, function* () {
      const startedAt = performance.now();
      yield* this.deps.requireAccount(userId);
      const prepared = yield* Effect.tryPromise({
        try: prepareReferences,
        catch: (error) => error,
      });
      const sourcePackets = yield* Effect.tryPromise({
        try: async () =>
          prepared.sources.length
            ? createMemexSourcePackets({
                sources: prepared.sources,
                annotations: prepared.annotations,
              })
            : [],
        catch: (error) => error,
      });
      const referencePreparationMs = performance.now() - startedAt;
      if (signal.aborted) return yield* Effect.fail(signal.reason);
      // The next account must not send the message of the previous one.
      yield* this.deps.requireAccount(userId);
      if (signal.aborted) return yield* Effect.fail(signal.reason);
      if (this.stopped.has(executionId)) return null;
      const accepted = yield* Effect.tryPromise({
        try: () =>
          this.deps.startExecution({
            ...execution,
            sourcePackets: sourcePackets.sort((left, right) =>
              left.id.localeCompare(right.id),
            ),
            metadata: {
              ...metadata,
              providerChatSourceEffects: {
                contentEntityIds: [
                  ...prepared.contentEntityIds,
                  ...prepared.selectorContentEntityIds,
                ],
                contentProcessingRequestIds:
                  prepared.contentProcessingRequestIds,
              },
            },
          }),
        catch: (error) => error,
      });
      return {
        execution: accepted,
        contentEntities: prepared.contentEntities,
        contentEntityIds: prepared.contentEntityIds,
        hydratedReferenceIdMap: prepared.hydratedReferenceIdMap,
        referencePreparationMs,
      };
    });
  }
}
