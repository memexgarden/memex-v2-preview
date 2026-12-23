import { Effect } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import type {
  AiExecution,
  AiExecutionEvent,
  AiExecutionStartRequest,
  AiRuntimeTaskKind,
} from "@app/common/features/ai-runtime/services/types";
import type {
  BackgroundModuleDeps,
  BackgroundModuleRemoteInterface,
} from "@/features/core/live/background-worker/common";
import type {
  AiRuntimeApprovalDecisionInput,
  AiRuntimeSubscriptionCeremony,
  CreateAiRuntimeApiKeyConnectionInput,
  StartAiRuntimeSubscriptionInput,
  UpdateAiRuntimeTaskPreferenceInput,
} from "../services/types";
import type {
  AiExecutionsBackgroundEvent,
  AiExecutionsBackgroundRemoteInterface,
} from "./types";

export class AiExecutionsBackgroundLogic extends LogicWithRPC<
  BackgroundModuleDeps,
  Record<string, never>,
  AiExecutionsBackgroundEvent,
  AiExecutionsBackgroundRemoteInterface &
    BackgroundModuleRemoteInterface<AiExecutionsBackgroundEvent>
> {
  private get runtimeService() {
    const service = this.deps.services.aiRuntime;
    if (!service) {
      throw new Error("Provider runtime service is not configured");
    }
    return service;
  }

  remoteInterface = {
    resolveTaskSelection: this.resolveTaskSelection.bind(this),
    listConnections: this.listConnections,
    listConnectionModels: this.listConnectionModels,
    refreshConnectionModels: this.refreshConnectionModels.bind(this),
    createApiKeyConnection: this.createApiKeyConnection.bind(this),
    startSubscription: this.startSubscription.bind(this),
    getSubscription: this.getSubscription,
    streamSubscription: this.streamSubscription,
    cancelSubscription: this.cancelSubscription.bind(this),
    submitSubscriptionCode: this.submitSubscriptionCode.bind(this),
    validateConnection: this.validateConnection.bind(this),
    deleteConnection: this.deleteConnection.bind(this),
    getTaskPreference: this.getTaskPreference.bind(this),
    updateTaskPreference: this.updateTaskPreference.bind(this),
    startExecution: this.startExecution.bind(this),
    getExecution: this.getExecution,
    streamExecution: this.streamExecution,
    decideApproval: this.decideApproval.bind(this),
    steerExecution: this.steerExecution.bind(this),
    cancelExecution: this.cancelExecution.bind(this),
    events: this.events,
  };

  constructor(deps: BackgroundModuleDeps) {
    super({ deps, initialState: {} });
  }

  private broadcastExecution(execution: AiExecution): void {
    this.events.emitDetached({
      type: "executionStateChanged",
      executionId: execution.id,
      status: execution.status,
      updatedAt: execution.updatedAt,
    });
  }

  private broadcastExecutionEvent(event: AiExecutionEvent): void {
    this.events.emitDetached({ type: "executionEvent", event });
    if (event.type === "status") {
      this.events.emitDetached({
        type: "executionStateChanged",
        executionId: event.executionId,
        status: event.status,
        updatedAt: event.occurredAt,
      });
    }
  }

  private runtimeReadEffect<T>(
    read: (signal: AbortSignal) => Promise<T>,
    signal: AbortSignal,
  ): Effect.Effect<T, unknown> {
    return Effect.tryPromise({
      try: () => read(signal),
      catch: (error) => error,
    });
  }

  listConnections() {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        this.runtimeReadEffect(
          (readSignal) =>
            this.runtimeService.listConnections({ signal: readSignal }),
          signal,
        ),
        signal,
      ),
    );
  }

  listConnectionModels(connectionId: string) {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        this.runtimeReadEffect(
          (readSignal) =>
            this.runtimeService.listConnectionModels(connectionId, {
              signal: readSignal,
            }),
          signal,
        ),
        signal,
      ),
    );
  }

  async refreshConnectionModels(connectionId: string) {
    return this.runtimeService.refreshConnectionModels(connectionId, {
      signal: this.rpcSignal,
    });
  }

  async createApiKeyConnection(input: CreateAiRuntimeApiKeyConnectionInput) {
    const connection = await this.runtimeService.createApiKeyConnection(input);
    this.events.emitDetached({ type: "connectionChanged", connection });
    return connection;
  }

  async startSubscription(input: StartAiRuntimeSubscriptionInput) {
    const ceremony = await this.runtimeService.startSubscription(input);
    this.events.emitDetached({ type: "subscriptionChanged", ceremony });
    return ceremony;
  }

  getSubscription(ceremonyId: string) {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        this.runtimeReadEffect(
          (readSignal) =>
            this.runtimeService.getSubscription(ceremonyId, {
              signal: readSignal,
            }),
          signal,
        ),
        signal,
      ),
    );
  }

  async *streamSubscription(
    ceremonyId: string,
  ): AsyncIterableIterator<AiRuntimeSubscriptionCeremony> {
    const rpcContextSignal = this.rpcContext?.signal;
    const lifetime = rpcContextSignal ? new AbortController() : undefined;
    const signal =
      rpcContextSignal && lifetime
        ? combineSignals(this.signal, rpcContextSignal, lifetime.signal)
        : this.signal;

    try {
      const stream = await runRpcRead(
        this.runtimeReadEffect(
          (readSignal) =>
            this.runtimeService.streamSubscription(ceremonyId, {
              signal: readSignal,
            }),
          signal,
        ),
        signal,
      );
      for await (const ceremony of stream) {
        signal.throwIfAborted();
        this.events.emitDetached({ type: "subscriptionChanged", ceremony });
        if (ceremony.connection) {
          this.events.emitDetached({
            type: "connectionChanged",
            connection: ceremony.connection,
          });
        }
        yield ceremony;
      }
    } finally {
      lifetime?.abort();
    }
  }

  async cancelSubscription(ceremonyId: string): Promise<void> {
    await this.runtimeService.cancelSubscription(ceremonyId);
  }

  async submitSubscriptionCode(
    ceremonyId: string,
    code: string,
  ): Promise<void> {
    await this.runtimeService.submitSubscriptionCode(ceremonyId, code);
  }

  async validateConnection(connectionId: string) {
    const connection =
      await this.runtimeService.validateConnection(connectionId);
    this.events.emitDetached({ type: "connectionChanged", connection });
    return connection;
  }

  async deleteConnection(connectionId: string): Promise<void> {
    await this.runtimeService.deleteConnection(connectionId);
    this.events.emitDetached({ type: "connectionDeleted", connectionId });
  }

  async resolveTaskSelection(
    taskKind: AiRuntimeTaskKind,
    selection?: { connectionId?: string; modelId?: string },
  ) {
    return this.runtimeService.resolveTaskSelection(taskKind, selection);
  }

  async getTaskPreference(taskKind: AiRuntimeTaskKind) {
    return this.runtimeService.getTaskPreference(taskKind);
  }

  async updateTaskPreference(
    taskKind: AiRuntimeTaskKind,
    input: UpdateAiRuntimeTaskPreferenceInput,
  ) {
    return this.runtimeService.updateTaskPreference(taskKind, input);
  }

  async startExecution(request: AiExecutionStartRequest) {
    const execution = await this.runtimeService.startExecution(request);
    this.broadcastExecution(execution);
    return execution;
  }

  getExecution(executionId: string) {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        this.runtimeReadEffect(
          (readSignal) =>
            this.runtimeService.getExecution(executionId, {
              signal: readSignal,
            }),
          signal,
        ),
        signal,
      ),
    );
  }

  async *streamExecution(
    executionId: string,
    options: { after?: number } = {},
  ): AsyncIterableIterator<AiExecutionEvent> {
    const rpcContextSignal = this.rpcContext?.signal;
    const lifetime = rpcContextSignal ? new AbortController() : undefined;
    const signal =
      rpcContextSignal && lifetime
        ? combineSignals(this.signal, rpcContextSignal, lifetime.signal)
        : this.signal;

    try {
      const stream = await this.runtimeService.streamExecution(executionId, {
        ...options,
        signal,
      });
      for await (const event of stream) {
        signal.throwIfAborted();
        this.broadcastExecutionEvent(event);
        yield event;
      }
    } finally {
      lifetime?.abort();
    }
  }

  async decideApproval(
    executionId: string,
    approvalId: string,
    input: AiRuntimeApprovalDecisionInput,
  ): Promise<void> {
    await this.runtimeService.decideApproval(executionId, approvalId, input);
  }

  async cancelExecution(executionId: string): Promise<void> {
    await this.runtimeService.cancelExecution(executionId);
  }

  async steerExecution(executionId: string, text: string): Promise<void> {
    await this.runtimeService.steerExecution(executionId, text);
  }
}
