import { parseAiExecutionSourceEffectsProtocolVersion } from "../../core/utils/common-runtime-values";
import type {
  AiExecution,
  AiExecutionApprovalDecision,
  AiExecutionRequest,
  AiExecutionSessionBinding,
  AiRuntimeConnection,
} from "../../core/types";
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

interface AdmittedExecution {
  execution: AiExecution;
  session: AiExecutionSessionBinding;
  authority: AbortController;
}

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

export class ExecutionCoordinator {
  private readonly active = new Map<string, ActiveExecution>();
  private readonly pendingCancellations = new Set<string>();
  private readonly running = new Set<Promise<void>>();
  private readonly sessionRuns = new Map<string, Promise<void>>();
  private readonly sessionCheckpoints = new Map<string, Promise<void>>();
  private readonly conversationAdmissions = new Map<string, Promise<void>>();
  private readonly admittedExecutions = new Map<string, AdmittedExecution>();
  private connectionCheck?: NodeJS.Timeout;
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
  ) {}

  hasActiveExecutions(): boolean {
    return (
      this.active.size > 0 ||
      this.running.size > 0 ||
      this.admittedExecutions.size > 0 ||
      this.sessionRuns.size > 0 ||
      this.sessionCheckpoints.size > 0 ||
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
    if (this.stopping) throw new Error("Provider runtime is shutting down");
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
      isStopping: () => this.stopping,
      cancelActiveExecutions: (owner: string, threadId: string) =>
        this.cancelActiveExecutionsForRestart(owner, threadId),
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
            getSessionRun: (sessionId) => this.sessionRuns.get(sessionId),
          },
          { userId, connection, request: executionRequest },
        );
    if ("existing" in admitted) return admitted.existing;
    const { execution, session, previousRun, releaseCapacity } = admitted;
    let markSessionReady: () => void = () => undefined;
    const sessionReady = new Promise<void>((resolve) => {
      markSessionReady = resolve;
    });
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
    const admission = {
      execution,
      session,
      authority: new AbortController(),
    };
    this.admittedExecutions.set(execution.id, admission);
    this.watchConnections();
    const running = this.run(
      admission,
      persistInitialChat,
      markSessionReady,
    ).catch((error: unknown) => {
      console.error("Provider execution lifecycle failed", {
        executionId: execution.id,
        userId: execution.userId,
        error: error instanceof Error ? error.message : String(error),
      });
    });
    this.running.add(running);
    this.sessionRuns.set(session.id, running);
    this.sessionCheckpoints.set(session.id, sessionReady);
    void running.finally(() => {
      markSessionReady();
      releaseCapacity();
      this.running.delete(running);
      this.admittedExecutions.delete(execution.id);
      if (this.sessionRuns.get(session.id) === running) {
        this.sessionRuns.delete(session.id);
      }
      if (this.sessionCheckpoints.get(session.id) === sessionReady) {
        this.sessionCheckpoints.delete(session.id);
      }
    });
    return execution;
  }

  async shutdown(): Promise<void> {
    this.stopping = true;
    this.credentials.shutdown();
    for (const active of this.active.values()) active.process.cancel();
    await Promise.allSettled(this.running);
    await this.chatIndexing.settled();
  }

  cancelConnection(userId: string, connectionId: string): void {
    for (const { execution, authority } of this.admittedExecutions.values()) {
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
    if (this.connectionCheck) return;
    if (!this.admittedExecutions.size) {
      this.failedConnectionChecks = 0;
      return;
    }
    this.connectionCheck = setTimeout(async () => {
      const admitted = Array.from(this.admittedExecutions.values());
      try {
        await this.verifyConnections(admitted);
        this.failedConnectionChecks = 0;
      } catch (error) {
        // One slow database response must not end every running task.
        this.failedConnectionChecks += 1;
        if (this.failedConnectionChecks >= MAX_FAILED_CONNECTION_CHECKS) {
          for (const { authority } of admitted) authority.abort(error);
        }
      } finally {
        this.connectionCheck = undefined;
        this.watchConnections();
      }
    }, 1_000);
    this.connectionCheck.unref();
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
    const admission = this.admittedExecutions.get(active.execution.id);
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

  private async cancelActiveExecutionsForRestart(
    userId: string,
    memexThreadId: string,
  ): Promise<void> {
    const draining = new Set<Promise<void>>();
    for (const admitted of this.admittedExecutions.values()) {
      if (
        admitted.execution.userId !== userId ||
        admitted.session.memexThreadId !== memexThreadId
      ) {
        continue;
      }
      this.pendingCancellations.add(admitted.execution.id);
      const active = this.active.get(admitted.execution.id);
      if (active) {
        const command = active.protocol.encodeCancel(active.execution);
        if (command) active.process.write(command);
        active.process.cancel();
      }
      const running = this.sessionRuns.get(admitted.session.id);
      if (running) draining.add(running);
    }
    await Promise.allSettled(draining);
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

  async cancel(userId: string, executionId: string): Promise<void> {
    const active = this.active.get(executionId);
    if (!active) {
      const execution = await this.storage.getExecution(userId, executionId);
      if (
        [
          "completed",
          "failed",
          "cancelled",
          "interrupted",
          "outcome_unknown",
        ].includes(execution.status)
      ) {
        throw new Error("Execution is already terminal");
      }
      this.pendingCancellations.add(executionId);
      return;
    }
    if (active.execution.userId !== userId)
      throw new Error("Active execution not found");
    // A successful provider result can still complete during the cancellation grace period.
    this.pendingCancellations.add(executionId);
    const command = active.protocol.encodeCancel(active.execution);
    if (command) active.process.write(command);
    setTimeout(() => active.process.cancel(), 5_000).unref();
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

  private async run(
    admission: AdmittedExecution,
    persistInitialChat: () => Promise<void>,
    markSessionReady: () => void,
  ): Promise<void> {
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
      verifyConnection: () => this.verifyConnections([admission]),
      onProviderStarted: (active) => this.active.set(execution.id, active),
      onAttemptEnded: ({ retrying }) => {
        this.active.delete(execution.id);
        if (!retrying) this.pendingCancellations.delete(execution.id);
      },
    };
    await runWithRetries(
      {
        events: this.events,
        runAttempt: (options) =>
          runExecutionAttempt(attemptDeps, control, {
            ...options,
            execution,
            session,
            persistInitialChat,
            markSessionReady,
            signal,
          }),
      },
      { execution, signal },
    );
  }
}
