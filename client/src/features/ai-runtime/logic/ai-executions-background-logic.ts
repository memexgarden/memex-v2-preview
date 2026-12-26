import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { readAccountAccessToken } from "@/features/core/utils/require-current-account";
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
    resolveTaskSelection: this.resolveTaskSelection,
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
    getTaskPreference: this.getTaskPreference,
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

  listConnections() {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(this.runtimeService.listConnectionsEffect({ signal }), signal),
    );
  }

  listConnectionModels(connectionId: string) {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        this.runtimeService.listConnectionModelsEffect(connectionId, {
          signal,
        }),
        signal,
      ),
    );
  }

  async refreshConnectionModels(connectionId: string) {
    return this.runtimeService.refreshConnectionModels(connectionId);
  }

  /** An accepted key is stored also when its caller goes away. */
  createApiKeyConnection(
    input: CreateAiRuntimeApiKeyConnectionInput,
    { expectedUserId }: { expectedUserId?: string } = {},
  ) {
    const { auth } = this.deps.services;
    return runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        const accessToken =
          expectedUserId === undefined
            ? undefined
            : yield* readAccountAccessToken(auth, expectedUserId);
        const connection = yield* Effect.tryPromise({
          try: () =>
            this.runtimeService.createApiKeyConnection(input, { accessToken }),
          catch: (error) => error,
        });
        this.events.emitDetached({ type: "connectionChanged", connection });
        return connection;
      }),
    );
  }

  async startSubscription(input: StartAiRuntimeSubscriptionInput) {
    const ceremony = await this.runtimeService.startSubscription(input);
    this.events.emitDetached({ type: "subscriptionChanged", ceremony });
    return ceremony;
  }

  getSubscription(ceremonyId: string) {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        this.runtimeService.getSubscriptionEffect(ceremonyId, { signal }),
        signal,
      ),
    );
  }

  streamSubscription(
    ceremonyId: string,
  ): AsyncIterableIterator<AiRuntimeSubscriptionCeremony> {
    return this.withRpcReadStream((signal) =>
      this.readSubscription(ceremonyId, signal),
    );
  }

  private async *readSubscription(
    ceremonyId: string,
    signal: AbortSignal,
  ): AsyncIterableIterator<AiRuntimeSubscriptionCeremony> {
    const stream = await runRpcRead(
      this.runtimeService.streamSubscriptionEffect(ceremonyId, { signal }),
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
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        this.runtimeService.resolveTaskSelectionEffect(taskKind, selection, {
          signal,
        }),
        signal,
      ),
    );
  }

  async getTaskPreference(taskKind: AiRuntimeTaskKind) {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        this.runtimeService.getTaskPreferenceEffect(taskKind, { signal }),
        signal,
      ),
    );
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
        this.runtimeService.getExecutionEffect(executionId, { signal }),
        signal,
      ),
    );
  }

  streamExecution(
    executionId: string,
    options: { after?: number } = {},
  ): AsyncIterableIterator<AiExecutionEvent> {
    return this.withRpcReadStream((signal) =>
      this.readExecution(executionId, { ...options, signal }),
    );
  }

  private async *readExecution(
    executionId: string,
    options: { after?: number; signal: AbortSignal },
  ): AsyncIterableIterator<AiExecutionEvent> {
    const stream = await this.runtimeService.streamExecution(
      executionId,
      options,
    );
    for await (const event of stream) {
      options.signal.throwIfAborted();
      this.broadcastExecutionEvent(event);
      yield event;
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
