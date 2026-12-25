import { Effect, type Scope } from "effect";
import { parseAiExecutionSourceEffectsProtocolVersion } from "../../core/utils/common-runtime-values";
import { attempt } from "../../core/utils/attempt";
import type {
  AiExecution,
  AiExecutionApprovalDecision,
  AiExecutionRequest,
  AiRuntimeConnection,
} from "../../core/types";
import {
  ExecutionAlreadyTerminalError,
  ExecutionNotFoundError,
  ExecutionStatusChangedError,
} from "../../core/utils/execution-state-errors";
import {
  addSyncRuntimeFinalizer,
  runRuntimeEffect,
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
import { EarlyCancellations } from "./early-cancellations";
import { ExecutionCapacity } from "./execution-capacity";
import { ConnectionRevokedError } from "./execution-failure";
import {
  failUnsavedExecution,
  persistInitialChatOnce,
} from "./persist-initial-chat";
import type { ChatIndexingServiceInterface } from "../services/types";
import { ExecutionWatcher } from "./execution-watcher";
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
    | "listCancelledExecutions"
    | "getConnection"
    | "getExecution"
    | "getExecutionIfExists"
    | "persistChatExecution"
    | "updateExecution"
  >;

const STOP_GRACE_PERIOD_MS = 5_000;
const STOPPABLE_STATUSES: AiExecution["status"][] = [
  "queued",
  "starting",
  "running",
  "waiting_for_input",
  "waiting_for_approval",
  "waiting_for_authentication",
  "waiting_for_quota",
  "checkpointing",
];

export class ExecutionCoordinator {
  private readonly active = new Map<string, ActiveExecution>();
  private readonly activeStops = new Map<
    ActiveExecution,
    { clearTimer?: () => void }
  >();
  private readonly pendingCancellations = new Set<string>();
  private readonly earlyCancellations = new EarlyCancellations();
  /** Aborted when a run must not wait for its next attempt. */
  private readonly runStops = new Map<string, AbortController>();
  private readonly conversationAdmissions = new Map<string, Promise<void>>();
  private readonly scopes: ExecutionScopeRegistry;
  private readonly watcher: ExecutionWatcher;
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
    addSyncRuntimeFinalizer(this.scopes.coordinatorScope, () =>
      this.earlyCancellations.clear(),
    );
    this.watcher = new ExecutionWatcher({
      storage,
      scopes: this.scopes,
      stop: (executionId) => this.stop(executionId),
    });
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
      connection: await runRuntimeEffect(
        this.storage.getConnection(userId, request.connectionId),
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
          const existing = await runRuntimeEffect(
            this.storage.getExecutionIfExists(
              userId,
              request.executionId,
              connection.capabilities,
            ),
          );
          if (existing) {
            assertRestartRequestMatches(existing, request);
            return existing;
          }
        }
        let releaseCapacity: () => void = () => undefined;
        try {
          return await runRuntimeEffect(
            this.createAdmitted(userId, request, connection, () => {
              releaseCapacity = this.capacity.acquire(userId, taskKind);
              return releaseCapacity;
            }),
          );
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

  private createAdmitted(
    userId: string,
    request: AiExecutionRequest,
    connection: AiRuntimeConnection,
    acquireCapacity: () => () => void,
  ): Effect.Effect<AiExecution, unknown> {
    return Effect.gen({ self: this }, function* () {
      const admitted = yield* this.admit(
        userId,
        request,
        connection,
        acquireCapacity,
      );
      if ("existing" in admitted) return admitted.existing;
      const { execution, session, previousRun, releaseCapacity } = admitted;
      const persistInitialChat = yield* persistInitialChatOnce(
        { storage: this.storage, chatIndexing: this.chatIndexing },
        { execution, session, previousRun },
      );
      if (!request.conversationRestart) {
        // Acceptance guarantees the message ID is durable, even when a
        // user retries before the provider finishes its answer.
        yield* persistInitialChat.pipe(
          Effect.tapError((error) =>
            failUnsavedExecution(this.storage, execution, error),
          ),
        );
      }
      // Without a wait before the admission, so that a Stop finds the run either
      // here or among the admitted ones. The run then ends before its provider
      // starts, as with a Stop that comes directly after the admission.
      if (this.earlyCancellations.take(userId, execution.id)) {
        this.requestStop(execution.id);
      }
      this.scopes.admit({
        execution,
        session,
        releaseCapacity,
        runEffect: (admission) => this.runEffect(admission, persistInitialChat),
      });
      this.watcher.start();
      return execution;
    });
  }

  private admit(
    userId: string,
    request: AiExecutionRequest,
    connection: AiRuntimeConnection,
    acquireCapacity: () => () => void,
  ): ReturnType<typeof admitConversationRestart> {
    return Effect.suspend(() => {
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
        return Effect.fail(new Error("Execution credential account mismatch"));
      }
      if (connection.status !== "connected") {
        return Effect.fail(
          new Error("Runtime connection requires authentication"),
        );
      }
      const control = {
        isStopping: () => this.stopping || this.scopes.isClosed(),
        cancelActiveExecutions: (owner: string, threadId: string) =>
          this.cancelActiveExecutionsForRestart(owner, threadId),
        acquireCapacity,
      };
      const restart = executionRequest.conversationRestart;
      return restart
        ? admitConversationRestart(
            { ...control, storage: this.storage, stateHomes: this.stateHomes },
            { userId, connection, request: executionRequest, restart },
          )
        : admitExecution(
            {
              ...control,
              storage: this.storage,
              getSessionRun: (sessionId) =>
                this.scopes.getSessionRun(sessionId),
            },
            { userId, connection, request: executionRequest },
          );
    });
  }

  shutdown(): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      this.stopping = true;
      this.credentials.shutdown();
      for (const stop of this.runStops.values()) {
        stop.abort(new Error("Provider runtime is shutting down"));
      }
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

  private async verifyActiveConnection(active: ActiveExecution): Promise<void> {
    const admission = this.scopes.getExecution(active.execution.id);
    if (!admission) throw new Error("Active execution not found");
    try {
      await runRuntimeEffect(this.watcher.verifyConnections([admission]));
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
    this.runStops.get(executionId)?.abort(new Error("Execution cancelled"));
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
    await runRuntimeEffect(
      this.storage.decideApproval({
        executionId,
        userId,
        decision,
      }),
    );
    await runRuntimeEffect(
      this.storage.updateExecution({
        userId,
        executionId,
        status: "running",
        expectedStatuses: ["waiting_for_approval", "running"],
      }),
    );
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

  /**
   * Stops a run of this process. For another run, this saves the Stop: its
   * own replica finds it, and a run whose replica is gone ends with it. This
   * remembers the Stop of a run that is not saved yet. The run of another user
   * gives the same answer as an unknown one.
   */
  cancel(userId: string, executionId: string): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const isOwn = (run?: { execution: AiExecution }) =>
        run?.execution.userId === userId;
      const isRunningHere = () =>
        isOwn(this.active.get(executionId)) ||
        isOwn(this.scopes.getExecution(executionId));
      let isSaved = true;
      if (!isOwn(this.active.get(executionId))) {
        const execution = yield* this.storage
          .getExecution(userId, executionId)
          .pipe(
            Effect.catchIf(
              (error) => error instanceof ExecutionNotFoundError,
              () => Effect.succeed(undefined),
            ),
          );
        if (execution && !STOPPABLE_STATUSES.includes(execution.status)) {
          return yield* Effect.fail(new ExecutionAlreadyTerminalError());
        }
        isSaved = Boolean(execution);
      }
      // The run can start here during the read above.
      if (isRunningHere()) return this.stop(executionId);
      if (!isSaved) return this.earlyCancellations.add(userId, executionId);
      yield* this.storage
        .updateExecution({
          userId,
          executionId,
          status: "cancelled",
          error: {
            code: "cancelled",
            message: "Execution cancelled",
            retryable: false,
          },
          expectedStatuses: STOPPABLE_STATUSES,
        })
        .pipe(
          // The run ended after the read above.
          Effect.mapError((error) =>
            error instanceof ExecutionStatusChangedError
              ? new ExecutionAlreadyTerminalError()
              : error,
          ),
        );
    });
  }

  private stop(executionId: string): void {
    this.requestStop(executionId);
    // A successful provider result can still complete during the cancellation grace period.
    const active = this.active.get(executionId);
    if (active) this.dispatchStopToActive(active, false);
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
    persistInitialChat: Effect.Effect<void, unknown>,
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
      verifyConnection: () => this.watcher.verifyConnections([admission]),
      findStop: () => this.watcher.findStops([admission]),
      onProviderStarted: (active) => this.active.set(execution.id, active),
      onAttemptEnded: ({ retrying }) => {
        const active = this.active.get(execution.id);
        if (active) {
          active.protocol.close?.();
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
                stopSignal,
              }),
          },
          { execution, signal, stopSignal },
        ),
      () => Effect.sync(() => this.runStops.delete(execution.id)),
    );
  }
}
