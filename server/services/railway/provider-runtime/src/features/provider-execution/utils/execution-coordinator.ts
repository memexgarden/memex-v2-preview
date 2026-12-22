import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { combineSignals } from "@app/common/features/cancellation/combine-signals";
import { subscriptionAuthenticationFailure } from "../../subscription-auth/utils/subscription-auth-failure";
import {
  AI_EXECUTION_SOURCE_EFFECTS_PROTOCOL_VERSION,
  AiRuntimeCitationValidationError,
  parseAiExecutionSourceEffectsProtocolVersion,
} from "../../core/utils/common-runtime-values";
import type {
  AiExecution,
  AiExecutionApprovalDecision,
  AiExecutionRequest,
  AiExecutionResult,
  AiExecutionSessionBinding,
  AiRuntimeConnection,
} from "../../core/types";
import { ProviderAdapterRegistry } from "../../provider-adapters/adapters/adapter-registry";
import { ExecutionAnswerStream } from "./execution-answer-stream";
import {
  ExecutionEventWriter,
  type ExecutionEventSink,
} from "./execution-event-writer";
import { ExecutionLatencyRecorder } from "./execution-latency";
import { createProviderTurn } from "./provider-events";
import {
  assertProviderCompleted,
  readProviderOutput,
  type ActiveExecution,
} from "./provider-output";
import type { RuntimeProcessHandle } from "./process-executor";
import type { ProviderProcessRunner } from "./provider-process-runner";
import { ExecutionWorkspaceManager } from "./workspace-manager";
import { NativeStateHomeManager } from "../../provider-state/utils/native-state-home";
import { restoreNativeHomeBundle } from "../../provider-state/utils/native-home-bundle";
import type {
  SubscriptionCredentialOwner,
  SubscriptionCredentialLease,
} from "../../subscription-auth/logic/subscription-credential-logic";
import { AiRuntimeStorage } from "../../provider-state/storage/ai-runtime-storage";
import { ExecutionMcpProxy } from "./mcp-proxy";
import { ProviderExecutionSourceRegistry } from "./source-registry";
import { assertRestartRequestMatches } from "./conversation-restart";
import {
  admitConversationRestart,
  admitExecution,
} from "./execution-admission";
import { ExecutionCapacity } from "./execution-capacity";
import {
  getPreparedSourceEffects,
  mergeExecutionStateChanges,
} from "./execution-coordinator-helpers";
import { validateFinalAnswer } from "./execution-citations";
import {
  ConnectionRevokedError,
  resolveExecutionFailure,
  RetryProviderRateLimitError,
  RetrySummaryAuthenticationError,
} from "./execution-failure";

interface AdmittedExecution {
  execution: AiExecution;
  session: AiExecutionSessionBinding;
  authority: AbortController;
}

const MAX_FAILED_CONNECTION_CHECKS = 5;
const RATE_LIMIT_RETRY_DELAYS_MS = [5_000, 10_000, 20_000] as const;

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
    private readonly storage: AiRuntimeStorage,
    private readonly adapters: ProviderAdapterRegistry,
    private readonly processes: ProviderProcessRunner,
    private readonly stateHomes: NativeStateHomeManager,
    private readonly workspaces: ExecutionWorkspaceManager,
    private readonly events: ExecutionEventSink,
    private readonly memexMcpUrl: string,
    private readonly credentials: SubscriptionCredentialOwner,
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
        this.storage.persistChatExecution({
          execution,
          session,
          assistantText: "",
          committedStateGeneration: session.stateGeneration,
          nativeSessionId: session.nativeSessionId,
          persistencePhase: "initial",
        }),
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
    const { execution } = admission;
    const toolFree =
      !execution.request.mcpPolicy.memexGatewayEnabled &&
      execution.request.toolPolicy.deniedToolNames?.includes("*") === true;
    const retryAuthentication =
      toolFree &&
      execution.request.taskKind === "content_summary" &&
      execution.request.instructionProfile.id === "content_summary";
    const retryRateLimit =
      toolFree &&
      (retryAuthentication || execution.request.taskKind === "auto_tagging");
    let authenticationRetried = false;
    let rateLimitRetries = 0;
    while (true) {
      try {
        await this.runAttempt(
          admission,
          persistInitialChat,
          markSessionReady,
          retryAuthentication && !authenticationRetried,
          authenticationRetried,
          retryRateLimit &&
            rateLimitRetries < RATE_LIMIT_RETRY_DELAYS_MS.length,
        );
        return;
      } catch (error) {
        if (error instanceof RetrySummaryAuthenticationError) {
          authenticationRetried = true;
          console.warn("[provider-runtime] summary_authentication_retry", {
            executionId: execution.id,
            connectionId: execution.connectionId,
          });
          continue;
        }
        if (!(error instanceof RetryProviderRateLimitError)) throw error;
        const delayMs =
          RATE_LIMIT_RETRY_DELAYS_MS[rateLimitRetries] +
          Math.floor(Math.random() * 1_000);
        rateLimitRetries += 1;
        console.warn("[provider-runtime] rate_limit_retry", {
          executionId: execution.id,
          connectionId: execution.connectionId,
          retry: rateLimitRetries,
          delayMs,
        });
        await this.events.append({
          execution,
          payload: {
            type: "status",
            status: "running",
            message: `Provider rate-limited; retrying in ${Math.ceil(delayMs / 1_000)} seconds (${rateLimitRetries}/${RATE_LIMIT_RETRY_DELAYS_MS.length}).`,
          },
        });
        const { signal } = admission.authority;
        try {
          await delay(delayMs, undefined, { signal });
        } catch (error) {
          // Let runAttempt record the interruption before doing any work.
          if (!signal.aborted) throw error;
        }
      }
    }
  }

  private async runAttempt(
    admission: AdmittedExecution,
    persistInitialChat: () => Promise<void>,
    markSessionReady: () => void,
    retryAuthentication: boolean,
    authenticationRetry = false,
    retryRateLimit = false,
  ): Promise<void> {
    let { execution } = admission;
    const { session, authority } = admission;
    const latency = new ExecutionLatencyRecorder(execution);
    const leaseToken = randomUUID();
    let leaseAcquired = false;
    let subscriptionLease: SubscriptionCredentialLease | undefined;
    let subscriptionAuthProvider: "codex" | "claude" | "muse" | undefined;
    let nativeHome:
      Awaited<ReturnType<NativeStateHomeManager["acquire"]>> | undefined;
    let workspace:
      Awaited<ReturnType<ExecutionWorkspaceManager["acquire"]>> | undefined;
    let providerProcess: RuntimeProcessHandle | undefined;
    let events = new ExecutionEventWriter(this.events, execution);
    const turn = createProviderTurn(session.nativeSessionId);
    let answer: ExecutionAnswerStream | undefined;
    let assistantText = "";
    let sourceRegistry: ProviderExecutionSourceRegistry | undefined;
    let chatPersistenceExecution = execution;
    let chatPersistenceResult: AiExecutionResult | undefined;
    let committedStateGeneration = session.stateGeneration;
    let finalChatPersistenceCompleted = false;
    let responseCompleted = false;
    let issuedMcpToken = false;
    let mcpProxy: ExecutionMcpProxy | undefined;
    let retryingAttempt = false;
    const preparedSourceEffects = getPreparedSourceEffects(execution);
    const persistSubscriptionCredential = async (): Promise<void> => {
      await subscriptionLease?.flush();
    };
    try {
      authority.signal.throwIfAborted();
      if (this.pendingCancellations.has(execution.id)) {
        throw new Error("Execution cancelled");
      }
      await persistInitialChat();
      authority.signal.throwIfAborted();
      const stored = await this.storage.startExecutionAttempt({
        userId: execution.userId,
        connectionId: execution.connectionId,
        sessionId: session.id,
        executionId: execution.id,
        expectedGeneration: session.stateGeneration,
        leaseToken,
      });
      leaseAcquired = true;
      authority.signal.throwIfAborted();
      execution = { ...execution, status: "running" };
      events = new ExecutionEventWriter(this.events, execution);
      events.appendLive({ type: "status", status: "running" });

      sourceRegistry = new ProviderExecutionSourceRegistry(
        execution.request.sourcePackets,
      );
      answer = new ExecutionAnswerStream(events, {
        messageId: `${execution.id}:assistant`,
        sources: sourceRegistry.packets,
      });
      // Only decrypt after the lease is registered for cleanup. Each
      // attempt gets its own fresh credential, including after a retry.
      if (!session.workspaceId) {
        throw new Error("Provider session has no workspace identity");
      }
      const connectionSecret = this.storage.decryptConnectionCredential(stored);
      const subscriptionProvider =
        connectionSecret.connection.provider === "codex" ||
        connectionSecret.connection.provider === "claude" ||
        connectionSecret.connection.provider === "muse"
          ? connectionSecret.connection.provider
          : undefined;
      const prepareNativeHome = async (directory?: string) => {
        nativeHome = await this.stateHomes.acquire({
          directory,
          sessionId: session.id,
          checkpoint: session.stateBundleId
            ? {
                objectPath: session.stateBundleId,
                generation: session.stateGeneration,
                checksum: session.stateBundleChecksum,
              }
            : undefined,
        });
      };
      const prepareProvider = async () => {
        if (
          subscriptionProvider &&
          connectionSecret.connection.authMode === "subscription"
        ) {
          return this.credentials.acquire({
            userId: execution.userId,
            connectionId: execution.connectionId,
            connectionCredential: connectionSecret,
            prepare: prepareNativeHome,
            forValidation: authenticationRetry,
          });
        }
        await prepareNativeHome();
        authority.signal.throwIfAborted();
        if (
          connectionSecret.connection.authMode === "subscription" &&
          !session.stateBundleId
        ) {
          if (!nativeHome)
            throw new Error("Provider native home was not prepared");
          await restoreNativeHomeBundle(
            connectionSecret.credential,
            nativeHome.path,
          );
        }
      };
      // Workspace acquisition clears a session directory, so it must
      // follow the lease. Wait for both resources even if one fails so
      // cleanup cannot race the other acquisition.
      const [providerSetup, workspaceSetup] = await Promise.allSettled([
        prepareProvider(),
        this.workspaces.acquire(execution.request, {
          workspaceId: session.workspaceId,
        }),
      ]);
      if (providerSetup.status === "fulfilled")
        subscriptionLease = providerSetup.value;
      if (workspaceSetup.status === "rejected") {
        if (providerSetup.status === "rejected") {
          throw new AggregateError(
            [providerSetup.reason, workspaceSetup.reason],
            "Provider and workspace preparation failed",
          );
        }
        throw workspaceSetup.reason;
      }
      workspace = workspaceSetup.value;
      if (providerSetup.status === "rejected") throw providerSetup.reason;
      if (subscriptionLease) subscriptionAuthProvider = subscriptionProvider;
      authority.signal.throwIfAborted();
      if (!nativeHome) throw new Error("Provider native home was not prepared");
      if (this.pendingCancellations.has(execution.id)) {
        throw new Error("Execution cancelled");
      }
      const adapter = this.adapters.get(execution.provider);
      let launchExecution = {
        ...execution,
        request: {
          ...execution.request,
          sourcePackets: sourceRegistry.packets,
        },
      };
      if (execution.request.mcpPolicy.memexGatewayEnabled) {
        const grantedScopes = ["api:read", "api:write"];
        const token = await this.storage.issueMcpToken({
          execution,
          scopes: grantedScopes,
        });
        issuedMcpToken = true;
        mcpProxy = await ExecutionMcpProxy.start({
          executionId: execution.id,
          upstreamMcpUrl: this.memexMcpUrl,
          upstreamAuthorization: `Bearer ${token}`,
          grantedScopes,
          registry: sourceRegistry,
          onSourceEffect: async (effect) => {
            events.appendLive({
              type: "source_effect",
              effect: {
                protocolVersion: AI_EXECUTION_SOURCE_EFFECTS_PROTOCOL_VERSION,
                contentEntityIds: effect.contentEntityIds,
                contentProcessingRequestIds: effect.contentProcessingRequestIds,
              },
            });
            answer!.replaceSources(sourceRegistry!.packets);
          },
        });
        launchExecution = {
          ...launchExecution,
          request: {
            ...launchExecution.request,
            mcpPolicy: {
              ...execution.request.mcpPolicy,
              servers: [
                {
                  id: "memex",
                  name: "Memex",
                  transport: "http",
                  url: mcpProxy.url,
                  enabled: true,
                  grantedScopes,
                  metadata: {
                    headers: {
                      Authorization: mcpProxy.authorizationHeader,
                    },
                  },
                },
              ],
            },
          },
        };
      }
      // Native home restoration, refresh and MCP setup can all take time.
      authority.signal.throwIfAborted();
      await this.verifyConnections([admission]);
      authority.signal.throwIfAborted();
      const launchCredential = subscriptionLease ?? connectionSecret;
      const protocol = adapter.createSession({
        connection: launchCredential.connection,
        execution: launchExecution,
        session,
        nativeHome: nativeHome.path,
        workspace: workspace.path,
        credential: launchCredential.credential,
      });
      const processTimeoutMs = 30 * 60_000;
      if (this.pendingCancellations.has(execution.id)) {
        throw new Error("Execution cancelled");
      }
      const providerStartedAt = performance.now();
      latency.record("provider_start");
      const process = await this.processes.start({
        executionId: execution.id,
        userId: execution.userId,
        provider: execution.provider,
        nativeHome: nativeHome.path,
        process: {
          ...protocol.launchSpec,
          signal: subscriptionLease
            ? combineSignals(authority.signal, subscriptionLease.signal)
            : authority.signal,
        },
        timeoutMs: processTimeoutMs,
      });
      providerProcess = process;
      const active: ActiveExecution = { execution, protocol, process };
      this.active.set(execution.id, active);
      if (this.pendingCancellations.has(execution.id)) {
        const command = protocol.encodeCancel(execution);
        if (command) process.write(command);
        process.cancel();
      }

      const { terminalStatus, citationRepairRequested } =
        await readProviderOutput(active, {
          turn,
          answer,
          events,
          latency,
          sources: sourceRegistry,
          preparedSourceEffects,
          takeTransportFailure: () => mcpProxy?.takeTransportFailure(),
          storage: this.storage,
          signal: authority.signal,
        });
      await assertProviderCompleted({
        process,
        terminalStatus,
        turn,
        latency,
        startedAt: providerStartedAt,
        timeoutMs: processTimeoutMs,
        signal: authority.signal,
      });

      const finalAnswer = validateFinalAnswer({
        execution,
        rawText: answer.rawText,
        sources: sourceRegistry.packets,
        repairRequested: citationRepairRequested,
      });
      assistantText = finalAnswer.text;

      for (const citation of finalAnswer.citations) {
        events.appendLive({ type: "citation", citation });
      }
      if (!answer.hasStreamedText) {
        events.appendLive({
          type: "message_delta",
          messageId: answer.messageId,
          text: assistantText,
        });
      }
      // This ends the user's response. Durable execution completion still
      // waits for storage so other consumers can rely on the checkpoint.
      events.appendLive({
        type: "message_completed",
        messageId: answer.messageId,
        text: assistantText,
      });
      responseCompleted = true;

      await process.wait();
      const flushStartedAt = performance.now();
      await events.flush();
      latency.record("event_queue_drained", performance.now() - flushStartedAt);

      const checkpointStartedAt = performance.now();
      authority.signal.throwIfAborted();
      await this.storage.updateExecution({
        userId: execution.userId,
        executionId: execution.id,
        status: "checkpointing",
      });
      await persistSubscriptionCredential();
      if (authenticationRetry) await subscriptionLease?.confirmValidation();
      const { nativeSessionId } = turn;
      if (session.capabilities.supportsSessionResume && !nativeSessionId) {
        throw new Error("Provider checkpoint is missing its native session ID");
      }
      const checkpoint = await nativeHome.capture(
        session.stateGeneration + 1,
        subscriptionAuthProvider === "codex"
          ? ["auth.json", "credential-recovery.json"]
          : subscriptionAuthProvider === "claude"
            ? [".credentials.json", "credential-recovery.json"]
            : subscriptionAuthProvider === "muse"
              ? [".config/muse/auth.json", "credential-recovery.json"]
              : undefined,
        workspace.path,
      );
      authority.signal.throwIfAborted();
      await this.storage.commitCheckpoint({
        sessionId: session.id,
        executionId: execution.id,
        expectedGeneration: session.stateGeneration,
        leaseToken,
        nativeSessionId,
        stateBundlePath: checkpoint.objectPath,
        stateBundleChecksum: checkpoint.checksum,
        lastSequence: events.lastSequence,
      });
      leaseAcquired = false;
      markSessionReady();
      await events.append({
        type: "checkpoint_created",
        stateGeneration: checkpoint.generation,
        stateBundleId: checkpoint.objectPath,
        nativeSessionId,
      });
      latency.record(
        "checkpoint_saved",
        performance.now() - checkpointStartedAt,
      );
      const result: AiExecutionResult = {
        version: 1,
        executionId: execution.id,
        status: "completed",
        output: finalAnswer.output,
        citations: finalAnswer.citations,
        artifacts: [],
        stateChanges: mergeExecutionStateChanges(
          preparedSourceEffects,
          sourceRegistry.getCumulativeStateChanges(),
        ),
        nativeSessionId,
        committedStateGeneration: checkpoint.generation,
      };
      const finalPersistenceStartedAt = performance.now();
      await persistInitialChat();
      await this.storage.persistChatExecution({
        execution,
        session,
        assistantText,
        reasoningText: answer.reasoningText,
        result,
        committedStateGeneration: checkpoint.generation,
        nativeSessionId,
        persistencePhase: "final",
        sourceEffects: mergeExecutionStateChanges(
          preparedSourceEffects,
          sourceRegistry.getCumulativeStateChanges(),
        ),
      });
      latency.record(
        "rewrite_saved",
        performance.now() - finalPersistenceStartedAt,
      );
      finalChatPersistenceCompleted = true;
      chatPersistenceResult = result;
      committedStateGeneration = checkpoint.generation;
      authority.signal.throwIfAborted();
      await events.append({ type: "completed", result });
      await events.flush();
      await this.storage.updateExecution({
        userId: execution.userId,
        executionId: execution.id,
        status: "completed",
        result,
      });
      latency.record("completed");
    } catch (error) {
      latency.record("failed");
      providerProcess?.cancel();
      await providerProcess?.wait().catch(() => undefined);
      let effectiveError = error;
      try {
        await persistSubscriptionCredential();
      } catch (credentialError) {
        effectiveError = credentialError;
      }
      if (authority.signal.aborted) effectiveError = authority.signal.reason;
      const {
        message,
        cancelled,
        outcomeUnknown,
        classified,
        status,
        executionError,
      } = resolveExecutionFailure({
        error: effectiveError,
        stderrTail: turn.stderrTail,
        providerErrorMessage: turn.providerErrorMessage,
        cancellationPending: this.pendingCancellations.has(execution.id),
        hasUnresolvedToolCalls: turn.unresolvedToolCalls.size > 0,
      });
      if (
        retryRateLimit &&
        !authority.signal.aborted &&
        !cancelled &&
        !outcomeUnknown &&
        !responseCompleted &&
        !this.pendingCancellations.has(execution.id) &&
        classified.code === "rate_limited" &&
        classified.retryable
      ) {
        retryingAttempt = true;
        throw new RetryProviderRateLimitError();
      }
      if (
        retryAuthentication &&
        !authority.signal.aborted &&
        !cancelled &&
        !outcomeUnknown &&
        !responseCompleted &&
        !this.pendingCancellations.has(execution.id) &&
        classified.status === "waiting_for_authentication"
      ) {
        // Dispose the failed process/home before runAttempt reloads the
        // same connection. Do not emit a terminal event or disable it yet.
        retryingAttempt = true;
        throw new RetrySummaryAuthenticationError();
      }
      const failedExecution: AiExecution = {
        ...execution,
        status,
        error: executionError,
        updatedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
      };
      if (effectiveError instanceof AiRuntimeCitationValidationError) {
        console.warn("[provider-runtime] citation_rejected", {
          executionId: execution.id,
          reason: effectiveError.reason,
          message: effectiveError.message,
          sourceCount: sourceRegistry?.packets.length ?? 0,
        });
      }
      if (responseCompleted) {
        console.error("Provider response finalization failed", {
          executionId: execution.id,
          error: message,
        });
      } else {
        // A stopped run keeps the answer text that already streamed.
        assistantText = cancelled ? (answer?.streamedText ?? "") : "";
      }
      chatPersistenceExecution = failedExecution;
      chatPersistenceResult = undefined;
      await this.storage.updateExecution({
        userId: execution.userId,
        executionId: execution.id,
        status,
        error: executionError,
      });
      if (
        status === "waiting_for_authentication" ||
        status === "waiting_for_quota"
      ) {
        await events.append({ type: "status", status });
      }
      await events.append({ type: "error", error: executionError });
      await events.flush();
      if (subscriptionLease && status === "waiting_for_authentication") {
        await subscriptionLease.requireReauthentication();
      }
    } finally {
      try {
        if (!finalChatPersistenceCompleted && !retryingAttempt) {
          await persistInitialChat();
          await this.storage.persistChatExecution({
            execution: chatPersistenceExecution,
            session,
            assistantText,
            reasoningText: answer?.reasoningText ?? "",
            result: chatPersistenceResult,
            committedStateGeneration,
            nativeSessionId: turn.nativeSessionId,
            persistencePhase: "final",
            sourceEffects: mergeExecutionStateChanges(
              preparedSourceEffects,
              sourceRegistry?.getCumulativeStateChanges() ?? {},
            ),
          });
        }
      } finally {
        this.active.delete(execution.id);
        if (!retryingAttempt) this.pendingCancellations.delete(execution.id);
        providerProcess?.cancel();
        await providerProcess?.wait().catch(() => undefined);
        await mcpProxy?.close().catch(() => undefined);
        if (leaseAcquired) {
          await this.storage
            .releaseSessionLease({
              sessionId: session.id,
              executionId: execution.id,
              leaseToken,
            })
            .catch(() => undefined);
        }
        await workspace?.dispose().catch(() => undefined);
        await nativeHome?.dispose().catch(() => undefined);
        try {
          if (issuedMcpToken) {
            await this.storage
              .revokeMcpTokens(execution.id)
              .catch((error: unknown) => {
                // Report even if closing the lease also fails.
                console.error("Provider MCP token revocation failed", {
                  executionId: execution.id,
                  errorType: error instanceof Error ? error.name : typeof error,
                });
                throw new Error("Provider MCP token revocation failed", {
                  cause: error,
                });
              });
          }
        } finally {
          await subscriptionLease?.close().catch((closeError) => {
            // Credential capture was already attempted before classifying
            // the outcome. Do not replace that outcome (or its retry).
            if (subscriptionAuthenticationFailure(closeError)) {
              console.warn(
                "[provider-runtime] credential_cleanup_authentication_failed",
                {
                  executionId: execution.id,
                },
              );
              return;
            }
            throw closeError;
          });
        }
      }
    }
  }
}
