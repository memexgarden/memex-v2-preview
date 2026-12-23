import { Effect } from "effect";
import {
  runCloudFunctionTask,
  runCloudFunctionWarmUp,
} from "../utils/cloud-function-task";
import type { MemexAuthSession } from "@/features/auth/types";
import { getFaviconAssetPathForHost } from "@app/common/features/core/utils/content/favicon-asset-path";
import type { CommonClientServiceDeps } from "@/features/core/live/services/types";
import type {
  CloudFunctionsServiceInterface,
  CloudFunctionName,
  CloudFunctionCallOptions,
  CloudFunctionMap,
  CloudFunctionRequestHeaders,
  CloudFunctionRequestHeadersProvider,
} from "@app/common/features/cloud-functions/services/types";
import type {
  SaveContentFunctionInput,
  SaveContentFunctionOutput,
} from "@app/common/features/page-interactions/handlers/types";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import type { AiRuntimeProvider } from "@app/common/features/ai-runtime/types";
import {
  buildStreamFunctionRequestHeaders,
  filterFunctionRequestHeaders,
  getCloudFunctionUrl,
} from "../utils/function-request";
import { MEMEX_API_KEY_HEADER } from "@app/common/features/core/utils/public-endpoints";
import type { MemexCompatibilityErrorEnvelope } from "@app/common/features/self-hosting/types";
import {
  isCloudFunctionReachabilityError,
  isInvalidJwtError,
  isLocalRuntimeUrl,
  isTransientFunctionError,
} from "../utils/cloud-function-errors";
import {
  extractErrorMessageFromResponse,
  normalizeFunctionInvokeError,
  type FunctionResponseError,
  type FunctionResponseErrorDeps,
} from "../utils/cloud-function-response-error";
import {
  readJsonStream,
  readTextStream,
  responseStream,
} from "../utils/cloud-function-stream";

export interface Deps extends CommonClientServiceDeps {
  db: CommonDataClient;
  getApiUrl: () => string;
  getFunctionsUrl: () => string;
  getPublishableKey: () => string;
  fetch?: typeof fetch;
  getAccessToken?: () => Promise<string | undefined>;
  /** Read on each use: the session store of `db` exists only after its setup. */
  getAuthClient: () => {
    getSession(): Promise<MemexAuthSession | null>;
    refreshSession(): Promise<MemexAuthSession>;
  };
  getFunctionRequestHeaders?: CloudFunctionRequestHeadersProvider;
  onCompatibilityError?: (
    envelope: MemexCompatibilityErrorEnvelope,
  ) => void | Promise<void>;
}

// TODO: Properly flesh this out so possible cloud function calls are centralized and fully typed
export class CloudFunctionsService implements CloudFunctionsServiceInterface {
  constructor(private readonly deps: Deps) {}

  private shouldOmitLocalAnonymousAuthHeaders(accessToken?: string): boolean {
    return this.isLocalFunctionsRuntime() && !accessToken;
  }

  private getFunctionRequestHeaders(): CloudFunctionRequestHeaders {
    return filterFunctionRequestHeaders(
      this.deps.getFunctionRequestHeaders?.(),
    );
  }

  private isLocalFunctionsRuntime(): boolean {
    return isLocalRuntimeUrl(this.deps.getFunctionsUrl());
  }

  private isTransientLocalFunctionError(error: unknown): boolean {
    return this.isLocalFunctionsRuntime() && isTransientFunctionError(error);
  }

  private getResponseErrorDeps(
    signal?: AbortSignal,
  ): FunctionResponseErrorDeps & {
    isLocalRuntime: () => boolean;
  } {
    return {
      captureError: (error, options) => {
        if (!signal?.aborted) {
          this.deps.getServices().errorHandling.captureError(error, options);
        }
      },
      onCompatibilityError: (envelope) => {
        if (!signal?.aborted) return this.deps.onCompatibilityError?.(envelope);
      },
      isLocalRuntime: () => this.isLocalFunctionsRuntime(),
    };
  }

  private async invokeFunctionViaDirectFetch<Name extends CloudFunctionName>(
    name: Name,
    input: CloudFunctionMap[Name]["input"],
    options?: {
      accessToken?: string;
      signal?: AbortSignal;
    },
  ): Promise<{
    data: CloudFunctionMap[Name]["output"] | null;
    error: unknown;
  }> {
    const url = getCloudFunctionUrl(this.deps.getFunctionsUrl(), name);
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...this.getFunctionRequestHeaders(),
    };
    const shouldOmitAuthHeaders = this.shouldOmitLocalAnonymousAuthHeaders(
      options?.accessToken,
    );

    if (!shouldOmitAuthHeaders) {
      headers[MEMEX_API_KEY_HEADER] = this.deps.getPublishableKey();
    }

    if (options?.accessToken) {
      headers.Authorization = `Bearer ${options.accessToken}`;
    }

    try {
      const response = await (this.deps.fetch ?? fetch)(url, {
        method: "POST",
        headers,
        body: JSON.stringify(input ?? {}),
        signal: options?.signal,
      });
      if (!response.ok) {
        return {
          data: null,
          error: {
            message: "Edge Function returned a non-2xx status code",
            context: response,
          },
        };
      }

      const contentType =
        response.headers.get("content-type")?.toLowerCase() ?? "";
      if (contentType.includes("application/json")) {
        return {
          data: (await response.json()) as CloudFunctionMap[Name]["output"],
          error: null,
        };
      }

      return {
        data:
          ((await response.text()) as unknown as CloudFunctionMap[Name]["output"]) ??
          null,
        error: null,
      };
    } catch (error) {
      return {
        data: null,
        error,
      };
    }
  }

  private async tryRefreshAccessToken(): Promise<string | undefined> {
    const configured = await this.deps.getAccessToken?.();
    if (configured) return configured;

    const auth = this.deps.getAuthClient();
    if (!(await auth.getSession())) return undefined;
    return (await auth.refreshSession()).access_token;
  }

  private async resolveStreamAccessToken(options?: {
    accessToken?: string;
  }): Promise<string | undefined> {
    const configured =
      options?.accessToken ?? (await this.deps.getAccessToken?.());
    if (configured) return configured;

    const auth = this.deps.getAuthClient();
    return (await auth.getSession())?.access_token;
  }

  private async openStreamResponse(
    functionName: string,
    data?: Record<string, unknown>,
    options?: {
      signal?: AbortSignal;
      accessToken?: string;
      skipJwtCheck?: boolean;
    },
  ): Promise<Response> {
    const { errorHandling } = this.deps.getServices();
    const url = getCloudFunctionUrl(this.deps.getFunctionsUrl(), functionName);
    const openStream = async (accessToken?: string): Promise<Response> => {
      const shouldOmitAuthHeaders =
        this.shouldOmitLocalAnonymousAuthHeaders(accessToken);
      return (this.deps.fetch ?? fetch)(url, {
        method: "POST",
        headers: buildStreamFunctionRequestHeaders({
          functionRequestHeaders: this.getFunctionRequestHeaders(),
          anonKey: this.deps.getPublishableKey(),
          accessToken,
          omitApiKey: shouldOmitAuthHeaders,
        }),
        body: JSON.stringify(data ?? {}),
        signal: options?.signal,
      });
    };
    const ensureStreamBody = (response: Response): Response => {
      if (!response.body) {
        throw new Error("No response body");
      }
      return response;
    };
    const throwTerminalStreamError = (
      response: Response,
      { message: responseMessage, errorCode, provider }: FunctionResponseError,
    ): never => {
      const err = new Error(
        `Stream function failed: ${response.status} ${response.statusText}${responseMessage ? ` ${responseMessage}` : ""}`,
      );
      if (errorCode) {
        (err as Error & { errorCode?: string }).errorCode = errorCode;
      }
      if (provider) {
        (err as Error & { provider?: AiRuntimeProvider }).provider = provider;
      }
      if (options?.signal?.aborted) {
        throw err;
      }
      errorHandling.captureError(err, {
        errorClass: "red",
        context: `[CloudFunctionsService] streamCall failed: ${functionName}`,
      });
      throw err;
    };
    const throwOpenStreamError = (error: unknown): never => {
      if (options?.signal?.aborted) {
        throw error;
      }
      const normalizedError = isCloudFunctionReachabilityError(error)
        ? Object.assign(
            new Error(
              `[CloudFunctionsService] ${String(
                functionName,
              )} could not reach Memex. Check your internet connection and try again.`,
            ),
            { cause: error },
          )
        : error;
      errorHandling.captureError(normalizedError, {
        errorClass: "red",
        context: `[CloudFunctionsService] streamCall failed: ${functionName}`,
      });
      throw normalizedError;
    };

    let response!: Response;

    try {
      const accessToken = await this.resolveStreamAccessToken(options);
      response = await openStream(accessToken);
    } catch (error) {
      throwOpenStreamError(error);
    }

    if (response.ok) {
      return ensureStreamBody(response);
    }

    const errorDetails = await extractErrorMessageFromResponse(
      response,
      this.getResponseErrorDeps(),
    );
    const error = {
      status: response.status,
      message:
        errorDetails.message ??
        `${response.status} ${response.statusText}`.trim(),
      context: response,
    };

    const shouldRetryWithRefreshedToken =
      !options?.accessToken &&
      !options?.skipJwtCheck &&
      isInvalidJwtError(error);

    if (!shouldRetryWithRefreshedToken) {
      return throwTerminalStreamError(response, errorDetails);
    }

    const refreshedToken =
      await this.tryRefreshAccessToken().catch(throwOpenStreamError);
    if (!refreshedToken)
      return throwTerminalStreamError(response, errorDetails);

    try {
      response = await openStream(refreshedToken);
    } catch (retryError) {
      throwOpenStreamError(retryError);
    }

    if (response.ok) {
      return ensureStreamBody(response);
    }

    return throwTerminalStreamError(
      response,
      await extractErrorMessageFromResponse(
        response,
        this.getResponseErrorDeps(),
      ),
    );
  }

  private callTokenEffect(options: CloudFunctionCallOptions, refresh = false) {
    return Effect.gen({ self: this }, function* () {
      const { getAccessToken } = this.deps;
      let configured = refresh ? undefined : options.accessToken;
      if (configured == null && getAccessToken) {
        configured = yield* Effect.tryPromise({
          try: () => getAccessToken.call(this.deps),
          catch: (error) => error,
        });
      }
      if (configured || options.skipJwtCheck) return configured;

      const auth = yield* Effect.try({
        try: () => this.deps.getAuthClient(),
        catch: (error) => error,
      });
      const session = yield* Effect.tryPromise({
        try: () => auth.getSession(),
        catch: (error) => error,
      });
      if (!session || !refresh) return session?.access_token;
      // Other calls share the session. Only this wait is interruptible.
      const refreshed = yield* Effect.tryPromise({
        try: () => auth.refreshSession(),
        catch: (error) => error,
      });
      return refreshed.access_token;
    });
  }

  call: CloudFunctionsServiceInterface["call"] = (
    functionName,
    data,
    options,
  ) =>
    this.callFunction(
      functionName as never,
      data as never,
      {
        captureError: true,
        accessToken: options?.accessToken,
        skipJwtCheck: options?.skipJwtCheck,
      },
      // oxlint-disable-next-line typescript/no-explicit-any
    ) as Promise<any>;

  callFunction<Input extends SaveContentFunctionInput>(
    name: "save-content-entity",
    input: Input,
    options?: CloudFunctionCallOptions<"save-content-entity">,
  ): Promise<SaveContentFunctionOutput<Input>>;
  callFunction<Name extends Exclude<CloudFunctionName, "save-content-entity">>(
    name: Name,
    input: CloudFunctionMap[Name]["input"],
    options?: CloudFunctionCallOptions<Name>,
  ): Promise<CloudFunctionMap[Name]["output"]>;
  callFunction(
    name: CloudFunctionName,
    input: CloudFunctionMap[CloudFunctionName]["input"],
    options: CloudFunctionCallOptions = {},
  ) {
    return runCloudFunctionTask({
      name,
      signal: options.signal,
      task: (signal) =>
        this.callFunctionEffect({ name, input, options, signal }),
    });
  }

  private callFunctionEffect({
    name,
    input,
    options,
    signal,
  }: {
    name: CloudFunctionName;
    input: CloudFunctionMap[CloudFunctionName]["input"];
    options: CloudFunctionCallOptions;
    signal?: AbortSignal;
  }) {
    return Effect.gen({ self: this }, function* () {
      let accessToken = yield* this.callTokenEffect(options);
      const { local, direct } = yield* Effect.try({
        try: () => {
          const local = this.isLocalFunctionsRuntime();
          const direct =
            (options.skipJwtCheck && !accessToken) ||
            (local && Object.keys(this.getFunctionRequestHeaders()).length > 0);
          return { local, direct };
        },
        catch: (error) => error,
      });

      const invoke = () =>
        Effect.tryPromise({
          try: () => {
            signal?.throwIfAborted();
            if (direct) {
              return this.invokeFunctionViaDirectFetch(name, input, {
                accessToken,
                signal,
              });
            }
            return this.deps.db.functions.invoke(name, {
              body: input ?? {},
              headers: {
                ...this.getFunctionRequestHeaders(),
                ...(accessToken
                  ? { Authorization: `Bearer ${accessToken}` }
                  : {}),
              },
              signal,
            });
          },
          catch: (error) => error,
        });

      let { data, error } = yield* invoke();
      if (
        !options.accessToken &&
        !options.skipJwtCheck &&
        isInvalidJwtError(error)
      ) {
        const refreshed = yield* this.callTokenEffect(options, true);
        if (refreshed) {
          accessToken = refreshed;
          ({ data, error } = yield* invoke());
        }
      }

      for (
        let attempt = 1;
        attempt <= 5 && local && isTransientFunctionError(error);
        attempt++
      ) {
        yield* Effect.sleep(300 * attempt);
        ({ data, error } = yield* invoke());
      }
      if (error) return yield* Effect.fail(error);
      return data;
    }).pipe(
      Effect.catch((error) =>
        Effect.gen({ self: this }, function* () {
          if (signal?.aborted) return yield* Effect.interrupt;
          const deps = this.getResponseErrorDeps(signal);
          const normalized = yield* Effect.tryPromise({
            try: () => normalizeFunctionInvokeError(error, name, deps),
            catch: (failure) => failure,
          });
          if (options.captureError) {
            deps.captureError(normalized, {
              errorClass: "red",
              context: `[CloudFunctionsService] Function call failed: ${name}`,
            });
          }
          return yield* Effect.fail(normalized);
        }),
      ),
    );
  }

  private reportStreamCleanup = (error: unknown) => {
    this.deps.getServices().errorHandling.captureError(error, {
      context: "Closing a cloud function response",
      errorClass: "yellow",
    });
  };

  streamCall = (async (
    functionName: string,
    data?: Record<string, unknown>,
    options: {
      signal?: AbortSignal;
      accessToken?: string;
      skipJwtCheck?: boolean;
    } = {},
  ) => {
    const response = await this.openStreamResponse(functionName, data, options);
    const body = response.body!;

    return {
      stream: responseStream({
        body,
        signal: options.signal,
        parse: readTextStream,
        report: this.reportStreamCleanup,
      }),
      data: Promise.resolve(undefined),
    } as unknown as Awaited<
      ReturnType<CloudFunctionsServiceInterface["streamCall"]>
    >;
  }) as CloudFunctionsServiceInterface["streamCall"];

  streamJsonCall = (async <ChunkType = unknown, T = unknown>(
    functionName: string,
    data?: Record<string, unknown>,
    options: {
      signal?: AbortSignal;
      accessToken?: string;
      skipJwtCheck?: boolean;
    } = {},
  ) => {
    const response = await this.openStreamResponse(functionName, data, options);
    const body = response.body!;
    return {
      stream: responseStream({
        body,
        signal: options.signal,
        parse: (reader) =>
          readJsonStream<ChunkType>(reader, (error) =>
            this.isTransientLocalFunctionError(error),
          ),
        report: this.reportStreamCleanup,
      }),
      data: Promise.resolve(undefined as T),
    };
  }) as CloudFunctionsServiceInterface["streamJsonCall"];

  fetchTweet: CloudFunctionsServiceInterface["fetchTweet"] = (input) =>
    this.callFunction("fetch-tweet", input, { captureError: true });

  fetchFavicon: CloudFunctionsServiceInterface["fetchFavicon"] = async (
    input,
  ) => {
    const assetPath = getFaviconAssetPathForHost(input.domain);
    if (assetPath) {
      const url = getCloudFunctionUrl(
        this.deps.getFunctionsUrl(),
        `public-image/${assetPath}`,
      );
      try {
        const response = await (this.deps.fetch ?? fetch)(url);
        if (response.ok) {
          return {
            status: "success",
            domain: input.domain,
            favicon_url: url,
            mimeType: response.headers.get("content-type") || "image/png",
            data: new Uint8Array(await response.arrayBuffer()),
          };
        }
      } catch (error) {
        this.deps.getServices().errorHandling.captureError(error, {
          errorClass: "yellow",
          context: "Reading a cached favicon",
        });
      }
    }
    return this.callFunction("fetch-favicon", input, { captureError: true });
  };

  fetchYoutubeTranscript: CloudFunctionsServiceInterface["fetchYoutubeTranscript"] =
    (input) =>
      this.callFunction("fetch-youtube-transcript", input, {
        captureError: true,
      });

  analyzeImageContent: CloudFunctionsServiceInterface["analyzeImageContent"] = (
    input,
  ) =>
    this.callFunction("analyze-image-content", input, {
      captureError: true,
    });

  fetchImageProxy: CloudFunctionsServiceInterface["fetchImageProxy"] = (
    input,
  ) =>
    this.callFunction(
      "fetch-image-proxy",
      { url: input.url },
      {
        captureError: true,
      },
    );

  saveLinkedInPost: CloudFunctionsServiceInterface["saveLinkedInPost"] = (
    input,
  ) =>
    this.callFunction("save-linked-in-post", input, {
      captureError: true,
    });

  warmUpFunction<Name extends CloudFunctionName>(
    name: Name,
    input: CloudFunctionMap[Name]["input"],
    options?: {
      signal?: AbortSignal;
      timeoutMs?: number;
    },
  ): Promise<void> {
    return runCloudFunctionWarmUp({
      name,
      signal: options?.signal,
      timeoutMs: options?.timeoutMs,
      task: () => this.warmUpFunctionEffect(name, input, options?.signal),
    });
  }

  private warmUpFunctionEffect<Name extends CloudFunctionName>(
    name: Name,
    input: CloudFunctionMap[Name]["input"],
    callerSignal?: AbortSignal,
  ) {
    return Effect.gen({ self: this }, function* () {
      const accessToken =
        name === "stream-search"
          ? yield* Effect.tryPromise({
              try: () => this.resolveStreamAccessToken(),
              catch: (error) => error,
            })
          : undefined;
      const { error } = yield* Effect.tryPromise({
        try: (requestSignal) =>
          this.invokeFunctionViaDirectFetch(name, input, {
            accessToken,
            signal: requestSignal,
          }),
        catch: (error) => error,
      });
      if (error && !callerSignal?.aborted) {
        const normalized = yield* Effect.tryPromise({
          try: () =>
            normalizeFunctionInvokeError(
              error,
              name,
              this.getResponseErrorDeps(callerSignal),
            ),
          catch: (failure) => failure,
        });
        return yield* Effect.fail(normalized);
      }
    });
  }
}
