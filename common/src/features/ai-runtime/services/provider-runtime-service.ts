import type {
  ApiKeyConnectionRequest,
  ProviderRuntimeServiceInterface,
  AiRuntimeConnection,
  AiRuntimeModel,
} from "../types";
import { Effect } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type {
  AiExecution,
  AiExecutionEvent,
  AiExecutionStartRequest,
  AiRuntimeTaskKind,
  AiRuntimeTaskPreference,
  AiRuntimeTaskSelection,
} from "./types";
import {
  assertOk,
  CancelCommandError,
  ExecutionAlreadyTerminalError,
  readNdjsonStream,
} from "../utils/provider-runtime-response";
import { runProviderExecution } from "../utils/run-provider-execution";

// The same limit as for the wake-up of a sleeping backend service.
const CANCEL_TIMEOUT_MS = 30_000;

function normalizeServiceUrl(serviceUrl: string): string {
  return serviceUrl.replace(/\/+$/g, "");
}

interface ProviderRuntimeServiceDeps {
  serviceUrl?: string;
  internalToken?: string;
  fetch?: typeof fetch;
  /**
   * Gets the failed cancel command of a run whose caller has left. That run can
   * continue at the provider, and nobody else sees the failure. The error holds
   * nothing that must stay out of a log.
   */
  reportCancelFailure?(
    error: CancelCommandError,
    run: { userId: string; executionId: string },
  ): void;
}

export class ProviderRuntimeService implements ProviderRuntimeServiceInterface {
  constructor(private readonly deps: ProviderRuntimeServiceDeps) {}

  private getServiceUrl(): string {
    const serviceUrl = this.deps.serviceUrl?.trim();
    if (!serviceUrl) {
      throw new Error("Provider runtime service URL is not configured");
    }
    return normalizeServiceUrl(serviceUrl);
  }

  private getHeaders(params: {
    userId: string;
    userJwt?: string;
  }): Record<string, string> {
    const internalToken = this.deps.internalToken?.trim();
    if (!internalToken) {
      throw new Error("Provider runtime internal token is not configured");
    }
    return {
      "Content-Type": "application/json",
      "x-provider-runtime-token": internalToken,
      "x-memex-user-id": params.userId,
      ...(params.userJwt?.trim()
        ? { "x-memex-user-jwt": params.userJwt.trim() }
        : {}),
    };
  }

  async listConnectionsForUser(params: {
    userId: string;
    userJwt?: string;
  }): Promise<AiRuntimeConnection[]> {
    const response = await (this.deps.fetch ?? fetch)(
      `${this.getServiceUrl()}/connections`,
      { method: "GET", headers: this.getHeaders(params) },
    );
    await assertOk(response);
    const body = (await response.json()) as {
      connections?: AiRuntimeConnection[];
    };
    return body.connections ?? [];
  }

  async createApiKeyConnectionForUser(
    params: ApiKeyConnectionRequest,
  ): Promise<AiRuntimeConnection> {
    const response = await (this.deps.fetch ?? fetch)(
      `${this.getServiceUrl()}/connections/api-key`,
      {
        method: "POST",
        redirect: "error",
        headers: this.getHeaders(params),
        body: JSON.stringify({
          provider: params.provider,
          apiKey: params.apiKey,
          billingCredential: params.billingCredential,
        }),
      },
    );
    await assertOk(response);
    const body = (await response.json()) as {
      connection: AiRuntimeConnection;
    };
    return body.connection;
  }

  async revokeConnectionForUser(params: {
    userId: string;
    connectionId: string;
  }): Promise<void> {
    const response = await (this.deps.fetch ?? fetch)(
      `${this.getServiceUrl()}/connections/${encodeURIComponent(
        params.connectionId,
      )}`,
      { method: "DELETE", headers: this.getHeaders(params) },
    );
    await assertOk(response);
  }

  async listConnectionModelsForUser(params: {
    userId: string;
    userJwt?: string;
    connectionId: string;
    signal?: AbortSignal;
  }): Promise<AiRuntimeModel[]> {
    const response = await (this.deps.fetch ?? fetch)(
      `${this.getServiceUrl()}/connections/${encodeURIComponent(
        params.connectionId,
      )}/models`,
      {
        method: "GET",
        headers: this.getHeaders(params),
        signal: params.signal,
      },
    );
    await assertOk(response);
    const body = (await response.json()) as { models?: AiRuntimeModel[] };
    return body.models ?? [];
  }

  async executeTaskForUser(params: {
    userId: string;
    userJwt?: string;
    request: AiExecutionStartRequest;
    signal?: AbortSignal;
  }): Promise<AsyncIterable<AiExecutionEvent>> {
    if (params.request.userId !== params.userId) {
      throw new Error(
        "Provider runtime request user does not match the authenticated user",
      );
    }
    const fetchImpl = this.deps.fetch ?? fetch;
    const executionsUrl = `${this.getServiceUrl()}/executions`;
    const headers = this.getHeaders(params);
    return runBoundaryEffect(
      runProviderExecution({
        request: params.request,
        signal: params.signal,
        start: (signal) =>
          fetchImpl(executionsUrl, {
            method: "POST",
            headers,
            body: JSON.stringify(params.request),
            signal,
          }),
        openStream: (executionId) =>
          fetchImpl(
            `${executionsUrl}/${encodeURIComponent(executionId)}/stream`,
            {
              method: "GET",
              headers: { ...headers, Accept: "application/x-ndjson" },
              signal: params.signal,
            },
          ),
        cancel: (executionId) =>
          this.cancelExecution({ ...params, executionId }).pipe(
            Effect.catch((error) =>
              Effect.sync(() => {
                // The run ended before its Stop arrived.
                if (error instanceof ExecutionAlreadyTerminalError) return;
                this.reportCancelFailure(new CancelCommandError(error), {
                  userId: params.userId,
                  executionId,
                });
              }),
            ),
          ),
      }),
    );
  }

  async replayExecutionForUser(params: {
    userId: string;
    userJwt?: string;
    executionId: string;
    afterSequence: number;
    signal?: AbortSignal;
  }): Promise<AsyncIterable<AiExecutionEvent>> {
    if (
      !Number.isSafeInteger(params.afterSequence) ||
      params.afterSequence < 0
    ) {
      throw new Error(
        "Provider runtime replay sequence must be a non-negative integer",
      );
    }
    const response = await (this.deps.fetch ?? fetch)(
      `${this.getServiceUrl()}/executions/${encodeURIComponent(
        params.executionId,
      )}/stream?after=${params.afterSequence}`,
      {
        method: "GET",
        headers: {
          ...this.getHeaders(params),
          Accept: "application/x-ndjson",
        },
        signal: params.signal,
      },
    );
    await assertOk(response);
    return readNdjsonStream<AiExecutionEvent>(response);
  }

  async cancelExecutionForUser(params: {
    userId: string;
    userJwt?: string;
    executionId: string;
  }): Promise<void> {
    return runBoundaryEffect(this.cancelExecution(params));
  }

  private cancelExecution(params: {
    userId: string;
    userJwt?: string;
    executionId: string;
  }): Effect.Effect<void, unknown> {
    return Effect.tryPromise({
      try: async (signal) => {
        const response = await (this.deps.fetch ?? fetch)(
          `${this.getServiceUrl()}/executions/${encodeURIComponent(
            params.executionId,
          )}/cancel`,
          {
            method: "POST",
            headers: this.getHeaders(params),
            signal: combineSignals(
              signal,
              AbortSignal.timeout(CANCEL_TIMEOUT_MS),
            ),
          },
        );
        await assertOk(response);
      },
      catch: (error) => error,
    });
  }

  private reportCancelFailure(
    error: CancelCommandError,
    run: { userId: string; executionId: string },
  ): void {
    if (this.deps.reportCancelFailure) {
      this.deps.reportCancelFailure(error, run);
    } else {
      console.error("[provider-runtime] cancel_failed", {
        ...run,
        ...error.details,
      });
    }
  }

  async steerExecutionForUser(params: {
    userId: string;
    userJwt?: string;
    executionId: string;
    text: string;
  }): Promise<void> {
    const text = params.text.trim();
    if (!text) {
      throw new Error("Provider steering text is required");
    }
    const response = await (this.deps.fetch ?? fetch)(
      `${this.getServiceUrl()}/executions/${encodeURIComponent(
        params.executionId,
      )}/steer`,
      {
        method: "POST",
        headers: this.getHeaders(params),
        body: JSON.stringify({ text }),
      },
    );
    await assertOk(response);
  }

  async getExecutionForUser(params: {
    userId: string;
    userJwt?: string;
    executionId: string;
  }): Promise<AiExecution | null> {
    const response = await (this.deps.fetch ?? fetch)(
      `${this.getServiceUrl()}/executions/${encodeURIComponent(
        params.executionId,
      )}`,
      { method: "GET", headers: this.getHeaders(params) },
    );
    if (response.status === 404) return null;
    await assertOk(response);
    const body = (await response.json()) as { execution: AiExecution };
    return body.execution;
  }

  async startExecutionForUser(params: {
    userId: string;
    userJwt?: string;
    request: AiExecutionStartRequest;
  }): Promise<AiExecution> {
    if (params.request.userId !== params.userId) {
      throw new Error(
        "Provider runtime request user does not match the authenticated user",
      );
    }
    const response = await (this.deps.fetch ?? fetch)(
      `${this.getServiceUrl()}/executions`,
      {
        method: "POST",
        headers: this.getHeaders(params),
        body: JSON.stringify(params.request),
      },
    );
    await assertOk(response);
    const body = (await response.json()) as { execution: AiExecution };
    return body.execution;
  }

  resolveTaskSelectionForUser(params: {
    userId: string;
    userJwt?: string;
    taskKind: AiRuntimeTaskKind;
    connectionId?: string;
    modelId?: string;
    waitForFirstFill?: boolean;
  }): Effect.Effect<AiRuntimeTaskSelection, unknown> {
    return Effect.gen({ self: this }, function* () {
      // A stop must also end an answer whose body is still on its way.
      const signal = yield* Effect.abortSignal;
      const url = yield* Effect.try({
        try: () =>
          new URL(
            `${this.getServiceUrl()}/preferences/${encodeURIComponent(params.taskKind)}/selection`,
          ),
        catch: (error) => error,
      });
      if (params.connectionId)
        url.searchParams.set("connectionId", params.connectionId);
      if (params.modelId) url.searchParams.set("modelId", params.modelId);
      if (params.waitForFirstFill === false)
        url.searchParams.set("waitForFirstFill", "false");
      const response = yield* Effect.tryPromise({
        try: () =>
          (this.deps.fetch ?? fetch)(url.toString(), {
            method: "GET",
            headers: this.getHeaders(params),
            signal,
          }),
        catch: (error) => error,
      });
      yield* Effect.tryPromise({
        try: () => assertOk(response),
        catch: (error) => error,
      });
      const body = yield* Effect.tryPromise({
        try: () =>
          response.json() as Promise<{ selection: AiRuntimeTaskSelection }>,
        catch: (error) => error,
      });
      return body.selection;
    }).pipe(Effect.scoped);
  }

  async getTaskPreferenceForUser(params: {
    userId: string;
    userJwt?: string;
    taskKind: AiRuntimeTaskKind;
  }): Promise<AiRuntimeTaskPreference | null> {
    const response = await (this.deps.fetch ?? fetch)(
      `${this.getServiceUrl()}/preferences/${encodeURIComponent(
        params.taskKind,
      )}`,
      { method: "GET", headers: this.getHeaders(params) },
    );
    await assertOk(response);
    const body = (await response.json()) as {
      preference?: AiRuntimeTaskPreference | null;
    };
    return body.preference ?? null;
  }

  async updateTaskPreferenceForUser(params: {
    userId: string;
    userJwt?: string;
    taskKind: AiRuntimeTaskKind;
    connectionId: string | null;
    modelId?: string | null;
    betaEnabled: boolean;
  }): Promise<AiRuntimeTaskPreference> {
    const response = await (this.deps.fetch ?? fetch)(
      `${this.getServiceUrl()}/preferences/${encodeURIComponent(
        params.taskKind,
      )}`,
      {
        method: "PUT",
        headers: this.getHeaders(params),
        body: JSON.stringify({
          connectionId: params.connectionId,
          ...(params.modelId !== undefined ? { modelId: params.modelId } : {}),
          betaEnabled: params.betaEnabled,
        }),
      },
    );
    await assertOk(response);
    const body = (await response.json()) as {
      preference: AiRuntimeTaskPreference;
    };
    return body.preference;
  }
}
