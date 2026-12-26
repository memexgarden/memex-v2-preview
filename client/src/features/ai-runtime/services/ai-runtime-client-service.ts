import { Effect } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import type {
  AiExecution,
  AiExecutionEvent,
  AiExecutionStartRequest,
  AiRuntimeTaskKind,
  AiRuntimeTaskSelection,
} from "@app/common/features/ai-runtime/services/types";
import type {
  AiRuntimeConnection,
  AiRuntimeModel,
} from "@app/common/features/ai-runtime/types";
import { isProviderRuntimeEnabled } from "@/features/core/utils/api-url";
import { AiRuntimeConfigurationError } from "../utils/ai-runtime-configuration-error";
import {
  assertOkEffect,
  readNdjsonStream,
  runAiRuntimeEffect,
  sleepWithSignalEffect,
} from "../utils/ai-runtime-http";
import type {
  AiRuntimeApprovalDecisionInput,
  AiRuntimeClientOptions,
  AiRuntimeServiceInterface,
  AiRuntimeSubscriptionCeremony,
  AiRuntimeTaskPreference,
  AiRuntimeWriteOptions,
  CreateAiRuntimeApiKeyConnectionInput,
  StartAiRuntimeSubscriptionInput,
  UpdateAiRuntimeTaskPreferenceInput,
} from "./types";

export interface AiRuntimeClientDeps {
  baseUrl?: string;
  getAccessToken: () => Promise<string | undefined>;
  refreshAccessToken?: () => Promise<string | undefined>;
  fetch?: typeof fetch;
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

function getAuthHeaders(
  accessToken: string | undefined,
): Record<string, string> {
  if (!accessToken) {
    throw new Error(
      "Provider runtime requests require an authenticated session",
    );
  }

  return { Authorization: `Bearer ${accessToken}` };
}

function jsonInit(
  method: "POST" | "PUT",
  body: unknown,
  signal?: AbortSignal,
): RequestInit {
  return {
    method,
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

export class AiRuntimeClientService implements AiRuntimeServiceInterface {
  private readonly baseUrl?: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly deps: AiRuntimeClientDeps) {
    this.baseUrl = deps.baseUrl?.trim()
      ? normalizeBaseUrl(deps.baseUrl)
      : undefined;
    this.fetchImpl = deps.fetch ?? globalThis.fetch.bind(globalThis);
  }

  private fetchAuthorizedEffect(
    input: RequestInfo | URL,
    init: RequestInit,
    pinnedToken?: string,
  ): Effect.Effect<Response, unknown> {
    return Effect.gen({ self: this }, function* () {
      const request = (accessToken: string | undefined) =>
        Effect.gen({ self: this }, function* () {
          const authHeaders = yield* Effect.try({
            try: () => getAuthHeaders(accessToken),
            catch: (error) => error,
          });
          return yield* Effect.tryPromise({
            try: () =>
              this.fetchImpl(input, {
                ...init,
                headers: {
                  ...init.headers,
                  ...authHeaders,
                },
              }),
            catch: (error) => error,
          });
        });

      // A new token could be the one of the next account.
      if (pinnedToken !== undefined) return yield* request(pinnedToken);
      const accessToken = yield* Effect.tryPromise({
        try: () => this.deps.getAccessToken(),
        catch: (error) => error,
      });
      const response = yield* request(accessToken);
      if (response.status !== 401 || !this.deps.refreshAccessToken) {
        return response;
      }

      const refreshAccessToken = this.deps.refreshAccessToken;
      const refreshedToken = yield* Effect.tryPromise({
        try: () => refreshAccessToken(),
        catch: (error) => error,
      });
      return yield* request(refreshedToken);
    });
  }

  private requestEffect(
    path: string,
    init: RequestInit,
    pinnedToken?: string,
  ): Effect.Effect<Response, unknown> {
    return Effect.gen({ self: this }, function* () {
      const baseUrl = yield* Effect.try({
        try: () => this.getBaseUrl(),
        catch: (error) => error,
      });
      const response = yield* this.fetchAuthorizedEffect(
        `${baseUrl}${path}`,
        init,
        pinnedToken,
      );
      yield* assertOkEffect(response);
      return response;
    });
  }

  private jsonRequestEffect<T>(
    path: string,
    init: RequestInit,
    pinnedToken?: string,
  ): Effect.Effect<T, unknown> {
    return this.requestEffect(path, init, pinnedToken).pipe(
      Effect.flatMap((response) =>
        Effect.tryPromise({
          try: () => response.json() as Promise<T>,
          catch: (error) => error,
        }),
      ),
    );
  }

  /** For a command whose answer has no body that the client needs. */
  private commandEffect(
    path: string,
    init: RequestInit,
  ): Effect.Effect<void, unknown> {
    return Effect.asVoid(this.requestEffect(path, init));
  }

  private getBaseUrl(): string {
    if (!isProviderRuntimeEnabled()) {
      throw new AiRuntimeConfigurationError("Provider runtime is disabled");
    }
    if (!this.baseUrl) {
      throw new AiRuntimeConfigurationError(
        "Missing Memex provider runtime endpoint",
      );
    }
    return this.baseUrl;
  }

  listConnectionsEffect(
    options: AiRuntimeClientOptions = {},
  ): Effect.Effect<AiRuntimeConnection[], unknown> {
    return Effect.gen({ self: this }, function* () {
      if (!isProviderRuntimeEnabled()) {
        return [];
      }
      const body = yield* this.jsonRequestEffect<{
        connections?: AiRuntimeConnection[];
      }>("/connections", { method: "GET", signal: options.signal });
      return body.connections ?? [];
    });
  }

  listConnections(
    options: AiRuntimeClientOptions = {},
  ): Promise<AiRuntimeConnection[]> {
    return runAiRuntimeEffect(
      this.listConnectionsEffect(options),
      options.signal,
    );
  }

  listConnectionModelsEffect(
    connectionId: string,
    options: AiRuntimeClientOptions = {},
  ): Effect.Effect<AiRuntimeModel[], unknown> {
    const callerSignal = options.signal;
    return Effect.gen({ self: this }, function* () {
      if (!isProviderRuntimeEnabled()) {
        return [];
      }
      const timeoutMs = 45_000;
      const deadline = Date.now() + timeoutMs;
      const timeoutController = new AbortController();
      const timeoutId = setTimeout(() => {
        timeoutController.abort(
          new DOMException("The operation timed out.", "TimeoutError"),
        );
      }, timeoutMs);
      const lifetime = callerSignal ? new AbortController() : undefined;
      const signal =
        callerSignal && lifetime
          ? combineSignals(
              callerSignal,
              timeoutController.signal,
              lifetime.signal,
            )
          : timeoutController.signal;

      return yield* Effect.gen({ self: this }, function* () {
        for (;;) {
          if (signal.aborted) {
            return yield* Effect.fail(signal.reason);
          }
          const baseUrl = yield* Effect.try({
            try: () => this.getBaseUrl(),
            catch: (error) => error,
          });
          const response = yield* this.fetchAuthorizedEffect(
            `${baseUrl}/connections/${encodeURIComponent(connectionId)}/models`,
            { method: "GET", signal },
          );
          if (response.status === 503) {
            const body = yield* Effect.tryPromise({
              try: () =>
                response
                  .clone()
                  .json()
                  .catch(() => null),
              catch: (error) => error,
            });
            if (body?.code === "model_catalog_refreshing") {
              const seconds = Number(response.headers.get("Retry-After") ?? 30);
              const retryAt = Math.min(
                deadline,
                Date.now() +
                  (Number.isFinite(seconds) && seconds > 0 ? seconds : 30) *
                    1000,
              );
              const waitMs = Math.max(0, retryAt - Date.now());
              if (waitMs > 0) {
                yield* sleepWithSignalEffect(waitMs, signal);
              }
              continue;
            }
          }
          yield* assertOkEffect(response);
          const body = yield* Effect.tryPromise({
            try: () =>
              response.json() as Promise<{ models?: AiRuntimeModel[] }>,
            catch: (error) => error,
          });
          return body.models ?? [];
        }
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            clearTimeout(timeoutId);
            lifetime?.abort();
          }),
        ),
      );
    });
  }

  listConnectionModels(
    connectionId: string,
    options: AiRuntimeClientOptions = {},
  ): Promise<AiRuntimeModel[]> {
    return runAiRuntimeEffect(
      this.listConnectionModelsEffect(connectionId, options),
      options.signal,
    );
  }

  /** Rediscovers the connection's models from its provider and stores them. */
  refreshConnectionModels(
    connectionId: string,
    options: AiRuntimeClientOptions = {},
  ): Promise<AiRuntimeModel[]> {
    return runAiRuntimeEffect(
      this.jsonRequestEffect<{ models?: AiRuntimeModel[] }>(
        `/connections/${encodeURIComponent(connectionId)}/models/refresh`,
        { method: "POST", signal: options.signal },
      ).pipe(Effect.map((body) => body.models ?? [])),
      options.signal,
    );
  }

  createApiKeyConnection(
    input: CreateAiRuntimeApiKeyConnectionInput,
    options: AiRuntimeWriteOptions = {},
  ): Promise<AiRuntimeConnection> {
    return runAiRuntimeEffect(
      this.jsonRequestEffect<{ connection: AiRuntimeConnection }>(
        "/connections/api-key",
        jsonInit("POST", input, options.signal),
        options.accessToken,
      ).pipe(Effect.map((body) => body.connection)),
      options.signal,
    );
  }

  startSubscription(
    input: StartAiRuntimeSubscriptionInput,
    options: AiRuntimeClientOptions = {},
  ): Promise<AiRuntimeSubscriptionCeremony> {
    return runAiRuntimeEffect(
      this.jsonRequestEffect<{ ceremony: AiRuntimeSubscriptionCeremony }>(
        "/connections/subscription/start",
        jsonInit("POST", input, options.signal),
      ).pipe(Effect.map((body) => body.ceremony)),
      options.signal,
    );
  }

  getSubscriptionEffect(
    ceremonyId: string,
    options: AiRuntimeClientOptions = {},
  ): Effect.Effect<AiRuntimeSubscriptionCeremony, unknown> {
    return this.jsonRequestEffect<{
      ceremony: AiRuntimeSubscriptionCeremony;
    }>(`/connections/subscription/${encodeURIComponent(ceremonyId)}`, {
      method: "GET",
      signal: options.signal,
      headers: { Accept: "application/json" },
    }).pipe(Effect.map((body) => body.ceremony));
  }

  getSubscription(
    ceremonyId: string,
    options: AiRuntimeClientOptions = {},
  ): Promise<AiRuntimeSubscriptionCeremony> {
    return runAiRuntimeEffect(
      this.getSubscriptionEffect(ceremonyId, options),
      options.signal,
    );
  }

  streamSubscriptionEffect(
    ceremonyId: string,
    options: AiRuntimeClientOptions = {},
  ): Effect.Effect<AsyncIterable<AiRuntimeSubscriptionCeremony>, unknown> {
    return Effect.gen({ self: this }, function* () {
      const baseUrl = yield* Effect.try({
        try: () => this.getBaseUrl(),
        catch: (error) => error,
      });
      const response = yield* this.fetchAuthorizedEffect(
        `${baseUrl}/connections/subscription/${encodeURIComponent(ceremonyId)}`,
        {
          method: "GET",
          signal: options.signal,
          headers: { Accept: "application/x-ndjson" },
        },
      );
      yield* assertOkEffect(response);
      return readNdjsonStream<AiRuntimeSubscriptionCeremony>(
        response,
        options.signal,
      );
    });
  }

  streamSubscription(
    ceremonyId: string,
    options: AiRuntimeClientOptions = {},
  ): Promise<AsyncIterable<AiRuntimeSubscriptionCeremony>> {
    return runAiRuntimeEffect(
      this.streamSubscriptionEffect(ceremonyId, options),
      options.signal,
    );
  }

  submitSubscriptionCode(
    ceremonyId: string,
    code: string,
    options: AiRuntimeClientOptions = {},
  ): Promise<void> {
    return runAiRuntimeEffect(
      this.jsonRequestEffect(
        `/connections/subscription/${encodeURIComponent(ceremonyId)}/code`,
        jsonInit("POST", { code }, options.signal),
      ).pipe(Effect.asVoid),
      options.signal,
    );
  }

  cancelSubscription(ceremonyId: string): Promise<void> {
    return runAiRuntimeEffect(
      this.commandEffect(
        `/connections/subscription/${encodeURIComponent(ceremonyId)}/cancel`,
        { method: "POST" },
      ),
    );
  }

  validateConnection(connectionId: string): Promise<AiRuntimeConnection> {
    return runAiRuntimeEffect(
      this.jsonRequestEffect<{ connection: AiRuntimeConnection }>(
        `/connections/${encodeURIComponent(connectionId)}/validate`,
        { method: "POST" },
      ).pipe(Effect.map((body) => body.connection)),
    );
  }

  deleteConnection(connectionId: string): Promise<void> {
    return runAiRuntimeEffect(
      this.commandEffect(`/connections/${encodeURIComponent(connectionId)}`, {
        method: "DELETE",
      }),
    );
  }

  resolveTaskSelectionEffect(
    taskKind: AiRuntimeTaskKind,
    selection: { connectionId?: string; modelId?: string } = {},
    options: AiRuntimeClientOptions = {},
  ): Effect.Effect<AiRuntimeTaskSelection, unknown> {
    const query = new URLSearchParams();
    if (selection.connectionId)
      query.set("connectionId", selection.connectionId);
    if (selection.modelId) query.set("modelId", selection.modelId);
    return this.jsonRequestEffect<{ selection: AiRuntimeTaskSelection }>(
      `/preferences/${encodeURIComponent(taskKind)}/selection?${query.toString()}`,
      { method: "GET", signal: options.signal },
    ).pipe(Effect.map((body) => body.selection));
  }

  getTaskPreferenceEffect(
    taskKind: AiRuntimeTaskKind,
    options: AiRuntimeClientOptions = {},
  ): Effect.Effect<AiRuntimeTaskPreference | null, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (!isProviderRuntimeEnabled()) {
        return null;
      }
      const body = yield* this.jsonRequestEffect<{
        preference?: AiRuntimeTaskPreference | null;
      }>(`/preferences/${encodeURIComponent(taskKind)}`, {
        method: "GET",
        signal: options.signal,
      });
      return body.preference ?? null;
    });
  }

  updateTaskPreference(
    taskKind: AiRuntimeTaskKind,
    input: UpdateAiRuntimeTaskPreferenceInput,
  ): Promise<AiRuntimeTaskPreference> {
    return runAiRuntimeEffect(
      this.jsonRequestEffect<{ preference: AiRuntimeTaskPreference }>(
        `/preferences/${encodeURIComponent(taskKind)}`,
        jsonInit("PUT", input),
      ).pipe(Effect.map((body) => body.preference)),
    );
  }

  startExecution(
    request: AiExecutionStartRequest,
    options: AiRuntimeClientOptions = {},
  ): Promise<AiExecution> {
    return runAiRuntimeEffect(
      this.jsonRequestEffect<{ execution: AiExecution }>(
        "/executions",
        jsonInit("POST", request, options.signal),
      ).pipe(Effect.map((body) => body.execution)),
      options.signal,
    );
  }

  getExecutionEffect(
    executionId: string,
    options: AiRuntimeClientOptions = {},
  ): Effect.Effect<AiExecution, unknown> {
    return this.jsonRequestEffect<{ execution: AiExecution }>(
      `/executions/${encodeURIComponent(executionId)}`,
      { method: "GET", signal: options.signal },
    ).pipe(Effect.map((body) => body.execution));
  }

  getExecution(
    executionId: string,
    options: AiRuntimeClientOptions = {},
  ): Promise<AiExecution> {
    return runAiRuntimeEffect(
      this.getExecutionEffect(executionId, options),
      options.signal,
    );
  }

  private streamExecutionEffect(
    executionId: string,
    options: AiRuntimeClientOptions & { after?: number } = {},
  ): Effect.Effect<AsyncIterable<AiExecutionEvent>, unknown> {
    return Effect.gen({ self: this }, function* () {
      const baseUrl = yield* Effect.try({
        try: () => this.getBaseUrl(),
        catch: (error) => error,
      });
      const url = new URL(
        `${baseUrl}/executions/${encodeURIComponent(executionId)}/stream`,
      );
      if (typeof options.after === "number") {
        url.searchParams.set("after", String(options.after));
      }

      const response = yield* this.fetchAuthorizedEffect(url, {
        method: "GET",
        signal: options.signal,
        headers: { Accept: "application/x-ndjson" },
      });
      yield* assertOkEffect(response);
      return readNdjsonStream<AiExecutionEvent>(response, options.signal);
    });
  }

  streamExecution(
    executionId: string,
    options: AiRuntimeClientOptions & { after?: number } = {},
  ): Promise<AsyncIterable<AiExecutionEvent>> {
    return runAiRuntimeEffect(
      this.streamExecutionEffect(executionId, options),
      options.signal,
    );
  }

  decideApproval(
    executionId: string,
    approvalId: string,
    input: AiRuntimeApprovalDecisionInput,
  ): Promise<void> {
    return runAiRuntimeEffect(
      this.commandEffect(
        `/executions/${encodeURIComponent(
          executionId,
        )}/approvals/${encodeURIComponent(approvalId)}/decision`,
        jsonInit("POST", input),
      ),
    );
  }

  cancelExecution(executionId: string): Promise<void> {
    return runAiRuntimeEffect(
      this.commandEffect(
        `/executions/${encodeURIComponent(executionId)}/cancel`,
        { method: "POST" },
      ),
    );
  }

  steerExecution(executionId: string, text: string): Promise<void> {
    return runAiRuntimeEffect(
      this.commandEffect(
        `/executions/${encodeURIComponent(executionId)}/steer`,
        jsonInit("POST", { text }),
      ),
    );
  }
}

export type {
  AiRuntimeApprovalDecisionInput,
  AiRuntimeClientOptions,
  AiRuntimeSubscriptionCeremony,
  AiRuntimeTaskPreference,
  CreateAiRuntimeApiKeyConnectionInput,
  StartAiRuntimeSubscriptionInput,
  UpdateAiRuntimeTaskPreferenceInput,
} from "./types";
