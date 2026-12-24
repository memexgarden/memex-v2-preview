import { Effect, type Scope } from "effect";
import { parseAiExecutionSourceEffectsProtocolVersion } from "../../core/utils/common-runtime-values";
import type {
  AiExecution,
  AiExecutionApprovalDecision,
  AiExecutionRequest,
  AiRuntimeConnection,
} from "../../core/types";
import {
  forkInRuntimeScope,
  runRuntimeEffect,
  sleepUnrefEffect,
} from "../../core/utils/runtime-scope";
import {
  runExecutionAttempt,
  type ExecutionAttemptControl,
  type ExecutionAttemptDeps,
} from "./execution-attempt";
import { runWithRetries } from "./execution-retries";
import type { ExecutionEventSink } from "./execution-event-writer";
import type { ActiveExecution } from "./provider-output";
import type { ProviderProcessRunner } from "./provider-process-runner";
import { ExecutionWorkspaceManager } from "./workspace-manager";
import type { AiRuntimeStorageInterface } from "../../provider-state/types";
import { assertRestartRequestMatches } from "./conversation-restart";
import {
  admitConversationRestart,
  admitExecution,
} from "./execution-admission";
import { ExecutionCapacity } from "./execution-capacity";
import { ConnectionRevokedError } from "./execution-failure";
import { startChatIndexing } from "./start-chat-indexing";
import type { ChatIndexingServiceInterface } from "../services/types";
import {
  ExecutionScopeRegistry,
  type AdmittedExecution,
} from "./execution-scopes";

type ExecutionCoordinatorStorage = ExecutionAttemptDeps["storage"] &
  Parameters<typeof admitExecution>[0]["storage"] &
  Parameters<typeof admitConversationRestart>[0]["storage"] &
  Pick<
    AiRuntimeStorageInterface,
    | "decideApproval"
    | "getAuthorizedConnectionOwners"
    | "getConnection"
    | "getExecution"
    | "getExecutionIfExists"
    | "persistChatExecution"
    | "updateExecution"
  >;

const MAX_FAILED_CONNECTION_CHECKS = 5;
const STOP_GRACE_PERIOD_MS = 5_000;

export class ExecutionCoordinator {
  private readonly active = new Map<string, ActiveExecution>();
  private readonly activeStops = new Map<
    ActiveExecution,
    { clearTimer?: () => void }
  >();
  private readonly pendingCancellations = new Set<string>();
  /** Aborted when a run must not wait for its next attempt. */
  private readonly runStops = new Map<string, AbortController>();
  private readonly conversationAdmissions = new Map<string, Promise<void>>();
  private readonly scopes: ExecutionScopeRegistry;
  private connectionWatcherActive = false;
  private failedConnectionChecks = 0;
  private stopping = false;

  constructor(
    private readonly storage: ExecutionCoordinatorStorage,
    private readonly adapters: ExecutionAttemptDeps["adapters"],
    private readonly processes: ProviderProcessRunner,
    private readonly stateHomes: ExecutionAttemptDeps["stateHomes"],
    private readonly workspaces: ExecutionWorkspaceManager,
    private readonly events: ExecutionEventSink,
    private readonly memexMcpUrl: string,
    private readonly credentials: ExecutionAttemptDeps["credentials"] & {
      shutdown(): void;
    },
    private readonly chatIndexing: ChatIndexingServiceInterface,
    private readonly capacity = new ExecutionCapacity(),
    processScope?: Scope.Scope,
  ) {
    this.scopes = new ExecutionScopeRegistry(processScope);
  }

  hasActiveExecutions(): boolean {
    return (
      this.active.size > 0 ||
      this.scopes.hasActiveWork() ||
      this.conversationAdmissions.size > 0
    );
  }

  async create(
    userId: string,
    request: AiExecutionRequest,
  ): Promise<AiExecution> {
    return this.createForTask(userId, request.taskKind, async () => ({
      request,
      connection: await this.storage.getConnection(
        userId,
        request.connectionId,
      ),
    }));
  }

  async createForTask(
    userId: string,
    taskKind: AiExecutionRequest["taskKind"],
    prepareRequest: () => Promise<{
      request: AiExecutionRequest;
      connection: AiRuntimeConnection;
    }>,
  ): Promise<AiExecution> {
    if (this.stopping || this.scopes.isClosed()) {
      throw new Error("Provider runtime is shutting down");
    }
    const { request, connection } = await prepareRequest();
    if (request.userId !== userId || request.taskKind !== taskKind) {
      throw new Error("Execution user id or task kind mismatch");
    }
    // Provider CLIs run as this server's own user. One that can still run
    // commands or read files here could read this server's secrets.
    const provider = connection.provider;
    const { capabilities } = this.adapters.get(provider);
    if (capabilities.supportsShell || capabilities.supportsFilesystem) {
      throw new Error(
        `${provider} runs are turned off until its local tools can be disabled`,
      );
    }
    const threadId = request.metadata?.memexThreadId;
    return this.withConversationAdmission(
      userId,
      typeof threadId === "string" ? threadId : undefined,
      async () => {
        if (request.conversationRestart) {
          const existing = await this.storage.getExecutionIfExists(
            userId,
            request.executionId,
            connection.capabilities,
          );
          if (existing) {
            assertRestartRequestMatches(existing, request);
            return existing;
          }
        }
        let releaseCapacity: () => void = () => undefined;
        try {
          return await this.createAdmitted(userId, request, connection, () => {
            releaseCapacity = this.capacity.acquire(userId, taskKind);
            return releaseCapacity;
          });
        } catch (error) {
          releaseCapacity();
          throw error;
        }
      },
    );
  }

  private async withConversationAdmission<T>(
    userId: string,
    threadId: string | undefined,
    admit: () => Promise<T>,
  ): Promise<T> {
    if (!threadId) return admit();
    const key = `${userId}:${threadId}`;
    const previous = this.conversationAdmissions.get(key);
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.conversationAdmissions.set(key, pending);
    await previous;
    try {
      return await admit();
    } finally {
      release();
      if (this.conversationAdmissions.get(key) === pending) {
        this.conversationAdmissions.delete(key);
      }
    }
  }

  private async createAdmitted(
    userId: string,
    request: AiExecutionRequest,
    connection: AiRuntimeConnection,
    acquireCapacity: () => () => void,
  ): Promise<AiExecution> {
    const executionRequest: AiExecutionRequest = {
      ...request,
      sourceEffectsProtocolVersion:
        parseAiExecutionSourceEffectsProtocolVersion(
          request.sourceEffectsProtocolVersion,
        ),
    };
    if (
      connection.userId !== userId ||
      connection.id !== executionRequest.connectionId
    ) {
      throw new Error("Execution credential account mismatch");
    }
    if (connection.status !== "connected") {
      throw new Error("Runtime connection requires authentication");
    }
    const control = {
      isStopping: () => this.stopping || this.scopes.isClosed(),
      cancelActiveExecutions: (owner: string, threadId: string) =>
        runRuntimeEffect(
          this.cancelActiveExecutionsForRestart(owner, threadId),
        ),
      acquireCapacity,
    };
    const restart = executionRequest.conversationRestart;
    const admitted = restart
      ? await admitConversationRestart(
          { ...control, storage: this.storage, stateHomes: this.stateHomes },
          { userId, connection, request: executionRequest, restart },
        )
      : await admitExecution(
          {
            ...control,
            storage: this.storage,
            getSessionRun: (sessionId) => this.scopes.getSessionRun(sessionId),
          },
          { userId, connection, request: executionRequest },
        );
    if ("existing" in admitted) return admitted.existing;
    const { execution, session, previousRun, releaseCapacity } = admitted;
    let initialChatPersistence: Promise<void> | undefined;
    const persistInitialChat = () =>
      (initialChatPersistence ??= (previousRun ?? Promise.resolve()).then(() =>
        this.storage
          .persistChatExecution({
            execution,
            session,
            assistantText: "",
            committedStateGeneration: session.stateGeneration,
            nativeSessionId: session.nativeSessionId,
            persistencePhase: "initial",
          })
          .then(() => startChatIndexing(this.chatIndexing, execution, session)),
      ));
    if (!executionRequest.conversationRestart) {
      try {
        // Acceptance guarantees the message ID is durable, even when a
        // user retries before the provider finishes its answer.
        await persistInitialChat();
      } catch (error) {
        await this.storage.updateExecution({
          userId,
          executionId: execution.id,
          status: "failed",
          error: {
            code: "internal_error",
            message: error instanceof Error ? error.message : String(error),
            retryable: false,
          },
        });
        throw error;
      }
    }
    this.scopes.admit({
      execution,
      session,
      releaseCapacity,
      runEffect: (admission) => this.runEffect(admission, persistInitialChat),
    });
    this.watchConnections();
    return execution;
  }

  shutdown(): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      this.stopping = true;
      this.credentials.shutdown();
      for (const stop of this.runStops.values()) stop.abort();
      for (const active of this.active.values()) active.process.cancel();
      yield* this.scopes.awaitAllRunning();
      yield* Effect.promise(() => this.chatIndexing.settled());
      yield* this.scopes.close();
    });
  }

  cancelConnection(userId: string, connectionId: string): void {
    for (const { execution, authority } of this.scopes.admittedValues()) {
      if (
        execution.userId === userId &&
        execution.connectionId === connectionId
      ) {
        authority.abort(new ConnectionRevokedError());
      }
    }
  }

  // Disconnect can be committed by another replica while a CLI is silent.
  // Keep at most one batched check in flight, only while runs are admitted.
  private watchConnections(): void {
    if (this.connectionWatcherActive || this.scopes.isClosed()) return;
    if (!this.scopes.admittedCount()) {
      this.failedConnectionChecks = 0;
      return;
    }
    this.connectionWatcherActive = true;
    const loop = Effect.gen({ self: this }, function* () {
      while (this.scopes.admittedCount() > 0 && !this.scopes.isClosed()) {
        yield* sleepUnrefEffect(1_000);
        const admitted = this.scopes.admittedValues();
        if (!admitted.length) break;
        const result = yield* Effect.result(
          Effect.tryPromise({
            try: () => this.verifyConnections(admitted),
            catch: (error) => error,
          }),
        );
        if (result._tag === "Success") {
          this.failedConnectionChecks = 0;
        } else {
          // One slow database response must not end every running task.
          this.failedConnectionChecks += 1;
          if (this.failedConnectionChecks >= MAX_FAILED_CONNECTION_CHECKS) {
            for (const { authority } of admitted) {
              authority.abort(result.failure);
            }
          }
        }
      }
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          this.connectionWatcherActive = false;
          if (!this.scopes.admittedCount()) {
            this.failedConnectionChecks = 0;
          } else if (!this.scopes.isClosed()) {
            this.watchConnections();
          }
        }),
      ),
    );
    forkInRuntimeScope(this.scopes.coordinatorScope, loop);
  }

  private async verifyConnections(
    admitted: AdmittedExecution[],
  ): Promise<void> {
    const ids = new Set(
      admitted.map(({ execution }) => execution.connectionId),
    );
    if (!ids.size) return;
    let owners: Map<string, string>;
    try {
      owners = await this.storage.getAuthorizedConnectionOwners([...ids]);
    } catch (error) {
      console.error("Provider connection authorization check failed", {
        connectionCount: ids.size,
        errorType: error instanceof Error ? error.name : typeof error,
      });
      throw new Error("Could not verify provider connection");
    }
    for (const { execution, authority } of admitted) {
      if (owners.get(execution.connectionId) !== execution.userId) {
        authority.abort(new ConnectionRevokedError());
      }
    }
  }

  private async verifyActiveConnection(active: ActiveExecution): Promise<void> {
    const admission = this.scopes.getExecution(active.execution.id);
    if (!admission) throw new Error("Active execution not found");
    try {
      await this.verifyConnections([admission]);
    } catch (error) {
      admission.authority.abort(error);
    }
    admission.authority.signal.throwIfAborted();
    if (this.active.get(active.execution.id) !== active) {
      throw new Error("Active execution not found");
    }
  }

  private cancelActiveExecutionsForRestart(
    userId: string,
    memexThreadId: string,
  ): Effect.Effect<void> {
    return Effect.suspend(() => {
      const draining = new Set<Promise<void>>();
      for (const admitted of this.scopes.admittedValues()) {
        if (
          admitted.execution.userId !== userId ||
          admitted.session.memexThreadId !== memexThreadId
        ) {
          continue;
        }
        this.requestStop(admitted.execution.id);
        const active = this.active.get(admitted.execution.id);
        if (active) {
          this.dispatchStopToActive(active, true);
        }
        const running = this.scopes.getSessionRun(admitted.session.id);
        if (running) draining.add(running);
      }
      return Effect.promise(() => Promise.allSettled(draining));
    }).pipe(Effect.asVoid);
  }

  private requestStop(executionId: string): void {
    this.pendingCancellations.add(executionId);
    this.runStops.get(executionId)?.abort();
  }

  private dispatchStopToActive(
    active: ActiveExecution,
    immediateCancel: boolean,
  ): void {
    let stop = this.activeStops.get(active);
    if (!stop) {
      const command = active.protocol.encodeCancel(active.execution);
      if (command) active.process.write(command);
      let clearTimer: (() => void) | undefined;
      if (!immediateCancel) {
        const timer = setTimeout(
          () => active.process.cancel(),
          STOP_GRACE_PERIOD_MS,
        );
        timer.unref();
        clearTimer = () => clearTimeout(timer);
      }
      stop = { clearTimer };
      this.activeStops.set(active, stop);
    }
    if (immediateCancel) {
      stop.clearTimer?.();
      stop.clearTimer = undefined;
      active.process.cancel();
    }
  }

  async approve(
    userId: string,
    executionId: string,
    decision: AiExecutionApprovalDecision,
  ): Promise<void> {
    const active = this.active.get(executionId);
    if (!active || active.execution.userId !== userId) {
      throw new Error("Active execution not found");
    }
    await this.storage.decideApproval({
      executionId,
      userId,
      decision,
    });
    await this.storage.updateExecution({
      userId,
      executionId,
      status: "running",
      expectedStatuses: ["waiting_for_approval", "running"],
    });
    await this.events.append({
      execution: active.execution,
      payload: { type: "approval_decided", decision },
    });
    await this.events.append({
      execution: active.execution,
      payload: { type: "status", status: "running" },
    });
    await this.verifyActiveConnection(active);
    active.process.write(active.protocol.encodeApproval(decision));
  }

  cancel(userId: string, executionId: string): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (!this.active.has(executionId)) {
        const admitted = this.scopes.getExecution(executionId);
        if (admitted && admitted.execution.userId !== userId) {
          return yield* Effect.fail(new Error("Active execution not found"));
        }
        const execution = yield* Effect.tryPromise({
          try: () => this.storage.getExecution(userId, executionId),
          catch: (error) => error,
        });
        if (
          [
            "completed",
            "failed",
            "cancelled",
            "interrupted",
            "outcome_unknown",
          ].includes(execution.status)
        ) {
          return yield* Effect.fail(new Error("Execution is already terminal"));
        }
      }
      // The provider can start during the read above.
      const active = this.active.get(executionId);
      if (active && active.execution.userId !== userId) {
        return yield* Effect.fail(new Error("Active execution not found"));
      }
      this.requestStop(executionId);
      // A successful provider result can still complete during the cancellation grace period.
      if (active) this.dispatchStopToActive(active, false);
    });
  }

  async steer(
    userId: string,
    executionId: string,
    text: string,
  ): Promise<void> {
    const active = this.active.get(executionId);
    if (!active || active.execution.userId !== userId) {
      throw new Error("Active execution not found");
    }
    await this.verifyActiveConnection(active);
    const steer = await active.protocol.prepareSteer(text);
    if (!steer) {
      throw new Error("The active provider does not support steering");
    }
    active.process.write(steer.command);
    await steer.accepted;
    await this.events.append({
      execution: active.execution,
      payload: {
        type: "user_message",
        messageId: `${executionId}:steer:${Date.now()}`,
        input: { type: "text", text },
      },
    });
  }

  private runEffect(
    admission: AdmittedExecution,
    persistInitialChat: () => Promise<void>,
  ): Effect.Effect<void, unknown> {
    const { execution, session, authority } = admission;
    const { signal } = authority;
    const attemptDeps = {
      storage: this.storage,
      adapters: this.adapters,
      processes: this.processes,
      stateHomes: this.stateHomes,
      workspaces: this.workspaces,
      events: this.events,
      memexMcpUrl: this.memexMcpUrl,
      credentials: this.credentials,
      chatIndexing: this.chatIndexing,
    };
    const control: ExecutionAttemptControl = {
      isCancellationPending: () => this.pendingCancellations.has(execution.id),
      dispatchPendingStop: (active) => this.dispatchStopToActive(active, true),
      isStopping: () => this.stopping,
      verifyConnection: () => this.verifyConnections([admission]),
      onProviderStarted: (active) => this.active.set(execution.id, active),
      onAttemptEnded: ({ retrying }) => {
        const active = this.active.get(execution.id);
        if (active) {
          this.activeStops.get(active)?.clearTimer?.();
          this.activeStops.delete(active);
          this.active.delete(execution.id);
        }
        if (!retrying) this.pendingCancellations.delete(execution.id);
      },
    };
    return Effect.acquireUseRelease(
      Effect.sync(() => {
        const stop = new AbortController();
        this.runStops.set(execution.id, stop);
        return stop.signal;
      }),
      (stopSignal) =>
        runWithRetries(
          {
            events: this.events,
            runAttempt: (options) =>
              runExecutionAttempt(attemptDeps, control, {
                ...options,
                execution,
                session,
                persistInitialChat,
                signal,
              }),
          },
          { execution, signal, stopSignal },
        ),
      () => Effect.sync(() => this.runStops.delete(execution.id)),
    );
  }
}
