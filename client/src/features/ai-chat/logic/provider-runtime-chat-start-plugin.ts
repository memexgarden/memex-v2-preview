import { Deferred, Effect } from "effect";
import type { ProviderOwnedChatSourcePreparationOutput } from "@app/common/features/ai-chat/types";
import type {
  AiExecution,
  AiExecutionStartRequest,
} from "@app/common/features/ai-runtime/services/types";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import { createMemexSourcePackets } from "@app/common/features/core/utils/ai/memex-source-packets";
import type {
  ProviderRuntimeChatStart,
  ProviderRuntimeChatStarted,
} from "./types";

type ChatStartInput = Pick<ProviderRuntimeChatStart, "execution"> & {
  prepareReferences: Effect.Effect<
    ProviderOwnedChatSourcePreparationOutput,
    unknown
  >;
};

interface ProviderRuntimeChatStartPluginDeps {
  /** Fails when this account is not the signed-in one. */
  requireAccount(userId: string): Effect.Effect<void, unknown>;
  startExecution(request: AiExecutionStartRequest): Promise<AiExecution>;
  onFailure(error: unknown): void;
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
    Deferred.Deferred<ProviderRuntimeChatStarted | null, unknown>
  >();
  private readonly stopped = new Set<string>();
  /** The messages of `pending` whose run has started. */
  private readonly started = new Set<string>();

  constructor(deps: ProviderRuntimeChatStartPluginDeps) {
    super({ deps, initialState: {} });
  }

  /** Gives null for a message that the user stopped during its preparation. */
  start(
    input: ChatStartInput,
  ): Effect.Effect<ProviderRuntimeChatStarted | null, unknown> {
    const { executionId } = input.execution;
    const { onFailure } = this.deps;
    return Effect.gen({ self: this }, function* () {
      const running = this.pending.get(executionId);
      if (running) return yield* Deferred.await(running);
      const started = Deferred.makeUnsafe<
        ProviderRuntimeChatStarted | null,
        unknown
      >();
      this.pending.set(executionId, started);
      return yield* this.prepareAndStart(input).pipe(
        // A closed view cannot report the failure.
        // oxlint-disable-next-line architecture/logic-signal -- Background plugin (Rule W): report a failed chat start even when the originating view has closed.
        Effect.tapError((error) => Effect.sync(() => onFailure(error))),
        Effect.onExit((exit) => {
          this.pending.delete(executionId);
          this.stopped.delete(executionId);
          this.started.delete(executionId);
          return Deferred.done(started, exit);
        }),
      );
    });
  }

  /**
   * Gives true when the message will not start. After the start it gives false,
   * and the view cancels the run itself.
   */
  stop(executionId: string): boolean {
    if (!this.pending.has(executionId) || this.started.has(executionId)) {
      return false;
    }
    this.stopped.add(executionId);
    return true;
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
      const prepared = yield* prepareReferences;
      const sourcePackets = prepared.sources.length
        ? yield* Effect.tryPromise({
            try: () =>
              createMemexSourcePackets({
                sources: prepared.sources,
                annotations: prepared.annotations,
              }),
            catch: (error) => error,
          })
        : [];
      const referencePreparationMs = performance.now() - startedAt;
      if (signal.aborted) return yield* Effect.interrupt;
      // The next account must not send the message of the previous one.
      yield* this.deps.requireAccount(userId);
      if (signal.aborted) return yield* Effect.interrupt;
      if (this.stopped.has(executionId)) return null;
      this.started.add(executionId);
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
