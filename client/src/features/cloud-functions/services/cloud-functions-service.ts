import { Effect } from "effect";
import {
  runCloudFunctionTask,
  runCloudFunctionWarmUp,
} from "../utils/cloud-function-task";
import { runCacheRead } from "@/features/core/utils/cache-read";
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
import {
  buildStreamFunctionRequestHeaders,
  filterFunctionRequestHeaders,
  getCloudFunctionUrl,
} from "../utils/function-request";
import { MEMEX_API_KEY_HEADER } from "@app/common/features/core/utils/public-endpoints";
import type { MemexCompatibilityErrorEnvelope } from "@app/common/features/self-hosting/types";
import {
  isInvalidJwtError,
  isLocalRuntimeUrl,
  isTransientFunctionError,
} from "../utils/cloud-function-errors";
import {
  normalizeFunctionInvokeErrorEffect,
  normalizeReachabilityError,
  readResponseErrorEffect,
  type FunctionResponseError,
  type FunctionResponseErrorDeps,
} from "../utils/cloud-function-response-error";
import { createStreamCalls } from "../utils/cloud-function-stream-calls";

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

  private invokeViaDirectFetchEffect(
    name: CloudFunctionName,
    input: CloudFunctionMap[CloudFunctionName]["input"],
    options: { accessToken?: string; signal?: AbortSignal },
  ) {
    return Effect.gen({ self: this }, function* () {
      const response = yield* Effect.tryPromise({
        try: async (requestSignal) => {
          const headers: Record<string, string> = {
            "Content-Type": "application/json",
            ...this.getFunctionRequestHeaders(),
          };
          if (!this.shouldOmitLocalAnonymousAuthHeaders(options.accessToken)) {
            headers[MEMEX_API_KEY_HEADER] = this.deps.getPublishableKey();
          }
          if (options.accessToken) {
            headers.Authorization = `Bearer ${options.accessToken}`;
          }
          return (this.deps.fetch ?? fetch)(
            getCloudFunctionUrl(this.deps.getFunctionsUrl(), name),
            {
              method: "POST",
              headers,
              body: JSON.stringify(input ?? {}),
              signal: options.signal ?? requestSignal,
            },
          );
        },
        catch: (error) => error,
      });
      if (!response.ok) {
        return yield* Effect.fail({
          message: "Edge Function returned a non-2xx status code",
          context: response,
        });
      }
      const contentType =
        response.headers.get("content-type")?.toLowerCase() ?? "";
      const data = yield* Effect.tryPromise({
        try: () =>
          (contentType.includes("application/json")
            ? response.json()
            : response.text()) as Promise<unknown>,
        catch: (error) => error,
      });
      return { data, error: null as unknown };
    }).pipe(
      Effect.catch((error) =>
        Effect.succeed({ data: null as unknown, error: error as unknown }),
      ),
    );
  }

  private openStreamEffect(
    functionName: string,
    data?: Record<string, unknown>,
    options: {
      signal?: AbortSignal;
      accessToken?: string;
      skipJwtCheck?: boolean;
    } = {},
  ): Effect.Effect<Response, unknown> {
    const { signal } = options;
    const openStream = (token: Effect.Effect<string | undefined, unknown>) =>
      Effect.gen({ self: this }, function* () {
        const accessToken = yield* token;
        return yield* Effect.tryPromise({
          // The caller's signal also ends the body, after this wait.
          try: async () =>
            (this.deps.fetch ?? fetch)(
              getCloudFunctionUrl(this.deps.getFunctionsUrl(), functionName),
              {
                method: "POST",
                headers: buildStreamFunctionRequestHeaders({
                  functionRequestHeaders: this.getFunctionRequestHeaders(),
                  anonKey: this.deps.getPublishableKey(),
                  accessToken,
                  omitApiKey:
                    this.shouldOmitLocalAnonymousAuthHeaders(accessToken),
                }),
                body: JSON.stringify(data ?? {}),
                signal,
              },
            ),
          catch: (error) => error,
        });
      }).pipe(
        Effect.mapError((error) =>
          normalizeReachabilityError(error, functionName),
        ),
      );
    const readError = (response: Response) =>
      readResponseErrorEffect(response, this.getResponseErrorDeps(signal));
    const failStream = (
      response: Response,
      { message, errorCode, provider }: FunctionResponseError,
    ) =>
      Effect.fail(
        Object.assign(
          new Error(
            `Stream function failed: ${response.status} ${response.statusText}${message ? ` ${message}` : ""}`,
          ),
          errorCode ? { errorCode } : {},
          provider ? { provider } : {},
        ),
      );

    return Effect.gen({ self: this }, function* () {
      const response = yield* openStream(
        this.callTokenEffect({ accessToken: options.accessToken }),
      );
      if (response.ok) return response;

      const details = yield* readError(response);
      const mayRefresh =
        !options.accessToken &&
        !options.skipJwtCheck &&
        isInvalidJwtError({
          status: response.status,
          message:
            details.message ??
            `${response.status} ${response.statusText}`.trim(),
          context: response,
        });
      const refreshed = mayRefresh
        ? yield* this.callTokenEffect({}, true).pipe(
            Effect.mapError((error) =>
              normalizeReachabilityError(error, functionName),
            ),
          )
        : undefined;
      if (!refreshed) return yield* failStream(response, details);

      const retried = yield* openStream(Effect.succeed(refreshed));
      return retried.ok
        ? retried
        : yield* failStream(retried, yield* readError(retried));
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (signal?.aborted) return;
          this.deps.getServices().errorHandling.captureError(error, {
            errorClass: "red",
            context: `[CloudFunctionsService] streamCall failed: ${functionName}`,
          });
        }),
      ),
      Effect.flatMap((response) =>
        response.body
          ? Effect.succeed(response)
          : Effect.fail(new Error("No response body")),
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

      const invoke = () => {
        if (direct) {
          return this.invokeViaDirectFetchEffect(name, input, {
            accessToken,
            signal,
          });
        }
        return Effect.tryPromise({
          try: () => {
            signal?.throwIfAborted();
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
      };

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

      if (local) {
        for (
          let attempt = 1;
          attempt <= 5 && isTransientFunctionError(error);
          attempt++
        ) {
          yield* Effect.sleep(300 * attempt);
          ({ data, error } = yield* invoke());
        }
      }
      if (error) return yield* Effect.fail(error);
      return data;
    }).pipe(
      Effect.catch((error) =>
        Effect.gen({ self: this }, function* () {
          if (signal?.aborted) return yield* Effect.interrupt;
          const deps = this.getResponseErrorDeps(signal);
          const normalized = yield* normalizeFunctionInvokeErrorEffect(
            error,
            name,
            deps,
          );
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

  private readonly streamCalls = createStreamCalls({
    open: (name, data, options) =>
      runCacheRead(this.openStreamEffect(name, data, options), options?.signal),
    isTransient: (error) => this.isTransientLocalFunctionError(error),
    report: (error) =>
      this.deps.getServices().errorHandling.captureError(error, {
        context: "Closing a cloud function response",
        errorClass: "yellow",
      }),
  });

  streamCall = this.streamCalls.streamCall;
  streamJsonCall = this.streamCalls.streamJsonCall;

  fetchTweet: CloudFunctionsServiceInterface["fetchTweet"] = (input) =>
    this.callFunction("fetch-tweet", input, { captureError: true });

  fetchFavicon: CloudFunctionsServiceInterface["fetchFavicon"] = (input) =>
    runCacheRead(
      this.readCachedFaviconEffect(input.domain).pipe(
        Effect.flatMap((cached) =>
          cached
            ? Effect.succeed(cached)
            : Effect.tryPromise({
                try: () =>
                  this.callFunction("fetch-favicon", input, {
                    captureError: true,
                  }),
                catch: (error) => error,
              }),
        ),
      ),
    );

  private readCachedFaviconEffect(domain: string) {
    return Effect.gen({ self: this }, function* () {
      const assetPath = getFaviconAssetPathForHost(domain);
      if (!assetPath) return null;
      const url = getCloudFunctionUrl(
        this.deps.getFunctionsUrl(),
        `public-image/${assetPath}`,
      );
      const response = yield* Effect.tryPromise({
        try: (signal) => (this.deps.fetch ?? fetch)(url, { signal }),
        catch: (error) => error,
      });
      if (!response.ok) return null;
      const bytes = yield* Effect.tryPromise({
        try: () => response.arrayBuffer(),
        catch: (error) => error,
      });
      return {
        status: "success" as const,
        domain,
        favicon_url: url,
        mimeType: response.headers.get("content-type") || "image/png",
        data: new Uint8Array(bytes),
      };
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          this.deps.getServices().errorHandling.captureError(error, {
            errorClass: "yellow",
            context: "Reading a cached favicon",
          });
          return null;
        }),
      ),
    );
  }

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
        name === "stream-search" ? yield* this.callTokenEffect({}) : undefined;
      const { error } = yield* this.invokeViaDirectFetchEffect(name, input, {
        accessToken,
      });
      if (error && !callerSignal?.aborted) {
        return yield* Effect.fail(
          yield* normalizeFunctionInvokeErrorEffect(
            error,
            name,
            this.getResponseErrorDeps(callerSignal),
          ),
        );
      }
    });
  }
}
