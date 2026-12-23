import { Cause, Effect, Exit } from "effect";
import type {
  AgentCreateUserInput,
  AgentCreateUserOutput,
  AgentCreateUserRequestOptions,
  GetAvailableTagNamesOutput,
  MemexRequestOptions,
  AddNoteToContentInput,
  AddNoteToContentOutput,
  SaveContentByUrlInput,
  SaveContentByUrlOutput,
  SaveContentEntityInput,
  SaveContentEntityOutput,
  SearchContentInput,
  SearchContentOutput,
  AvailablePlansOutput,
} from "./types.js";

export * from "./types.js";

export type MemexFetch = typeof fetch;

export type MemexClientOptions = {
  baseUrl?: string;
  apiKey?: string;
  bearerToken?: string;
  fetch?: MemexFetch;
  headers?: HeadersInit;
};

type JsonBody = Record<string, unknown>;

const DEFAULT_BASE_URL = "https://memex.garden/api";

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

function buildHeaders(init?: HeadersInit): Headers {
  return new Headers(init);
}

function readErrorMessage(payload: unknown): string | undefined {
  if (!payload || typeof payload !== "object") {
    return undefined;
  }

  const record = payload as Record<string, unknown>;
  const candidates = [
    record.message,
    record.error,
    record.details,
    record.msg,
  ].filter((value): value is string => typeof value === "string");

  return candidates.find((value) => value.trim().length > 0)?.trim();
}

export class MemexApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly responseBody?: unknown,
    readonly errorCode?: string,
  ) {
    super(message);
    this.name = "MemexApiError";
  }
}

export class MemexClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: MemexFetch;
  private readonly defaultHeaders: HeadersInit;
  private apiKey?: string;
  private bearerToken?: string;

  constructor(options: MemexClientOptions = {}) {
    this.baseUrl = trimTrailingSlash(options.baseUrl ?? DEFAULT_BASE_URL);
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    if (typeof this.fetchImpl !== "function") {
      throw new Error(
        "No fetch implementation was provided. Pass options.fetch in runtimes without global fetch.",
      );
    }
    this.defaultHeaders = options.headers ?? {};
    this.apiKey = options.apiKey;
    this.bearerToken = options.bearerToken;
  }

  setApiKey(apiKey: string | undefined): void {
    this.apiKey = apiKey;
  }

  setBearerToken(bearerToken: string | undefined): void {
    this.bearerToken = bearerToken;
  }

  async search(
    input: SearchContentInput,
    options?: MemexRequestOptions,
  ): Promise<SearchContentOutput> {
    return this.postJson("/search", input, options);
  }

  async searchContent(
    input: SearchContentInput,
    options?: MemexRequestOptions,
  ): Promise<SearchContentOutput> {
    return this.search(input, options);
  }

  async saveContentByUrl(
    input: SaveContentByUrlInput,
    options?: MemexRequestOptions,
  ): Promise<SaveContentByUrlOutput> {
    return this.postCommand("/save-content-by-url", input, options);
  }

  async saveContentEntity(
    input: SaveContentEntityInput,
    options?: MemexRequestOptions,
  ): Promise<SaveContentEntityOutput> {
    return this.postCommand("/save-content-entity", input, options);
  }

  async addNoteToContent(
    input: AddNoteToContentInput,
    options?: MemexRequestOptions,
  ): Promise<AddNoteToContentOutput> {
    return this.postCommand("/add-note-to-content", input, options);
  }

  async getAvailablePlans(
    options?: MemexRequestOptions,
  ): Promise<AvailablePlansOutput> {
    return this.postJson("/get-available-plans", {}, options);
  }

  async getAvailableTagNames(
    options?: MemexRequestOptions,
  ): Promise<GetAvailableTagNamesOutput> {
    return this.postJson("/get-available-tag-names", {}, options);
  }

  async agentCreateUser(
    input: AgentCreateUserInput,
    options: AgentCreateUserRequestOptions,
  ): Promise<AgentCreateUserOutput> {
    const headers = buildHeaders(options.headers);
    headers.set("x-agent-service-token", options.agentServiceToken);

    return this.postCommand("/agent-create-user", input, {
      ...options,
      headers,
    });
  }

  private resolveAuthHeader(
    options?: MemexRequestOptions,
  ): [string, string] | undefined {
    if (options?.bearerToken) {
      return ["Authorization", `Bearer ${options.bearerToken}`];
    }
    if (options?.apiKey) {
      return ["X-Api-Key", options.apiKey];
    }
    if (this.bearerToken) {
      return ["Authorization", `Bearer ${this.bearerToken}`];
    }
    if (this.apiKey) {
      return ["X-Api-Key", this.apiKey];
    }
    return undefined;
  }

  private postCommand<ResponseBody>(
    path: string,
    body: JsonBody,
    { signal, ...options }: MemexRequestOptions = {},
  ): Promise<ResponseBody> {
    // Rule W: the caller can withdraw only before dispatch.
    signal?.throwIfAborted();
    return this.postJson(path, body, options);
  }

  private async postJson<ResponseBody>(
    path: string,
    body: JsonBody,
    options?: MemexRequestOptions,
  ): Promise<ResponseBody> {
    const signal = options?.signal;
    signal?.throwIfAborted();
    const headers = buildHeaders(this.defaultHeaders);
    headers.set("Content-Type", "application/json");

    const authHeader = this.resolveAuthHeader(options);
    if (authHeader) {
      headers.set(authHeader[0], authHeader[1]);
    }

    for (const [key, value] of buildHeaders(options?.headers).entries()) {
      headers.set(key, value);
    }

    const request = Effect.gen({ self: this }, function* () {
      const response = yield* requestStep(() =>
        this.fetchImpl(`${this.baseUrl}${path}`, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          signal,
        }),
      );

      if (!response.ok) {
        const contentType = response.headers.get("content-type")?.toLowerCase();
        // Keep the HTTP status even when the server sends an unreadable error body.
        const payload: unknown = yield* requestStep(() =>
          contentType?.includes("application/json")
            ? response.json()
            : response.text(),
        ).pipe(Effect.catch(() => Effect.succeed(undefined)));
        return yield* Effect.fail(apiError(response, payload));
      }

      const data: unknown = yield* requestStep(() => response.json());
      if (data == null || typeof data !== "object" || Array.isArray(data)) {
        return yield* Effect.fail(
          new MemexApiError(
            "Expected a JSON object in the Memex API response",
            response.status,
          ),
        );
      }
      return data as ResponseBody;
    });

    const exit = await Effect.runPromiseExit(request, { signal });
    signal?.throwIfAborted();
    if (Exit.isFailure(exit)) throw Cause.squash(exit.cause);
    return exit.value;
  }
}

function requestStep<A>(run: () => Promise<A>) {
  return Effect.tryPromise({ try: run, catch: (error) => error });
}

function apiError(response: Response, payload: unknown): MemexApiError {
  const message =
    readErrorMessage(payload) ??
    `${response.status} ${response.statusText}`.trim();
  const errorCode =
    payload &&
    typeof payload === "object" &&
    "errorCode" in payload &&
    typeof payload.errorCode === "string"
      ? payload.errorCode
      : undefined;
  return new MemexApiError(message, response.status, payload, errorCode);
}
