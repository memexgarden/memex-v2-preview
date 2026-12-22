import type { MemexAuthSession } from "@/features/auth/types";
import { getFaviconAssetPathForHost } from "@app/common/features/favicons/asset-path";
import type { CommonClientServiceDeps } from "@/services/types";
import type {
  CloudFunctionsServiceInterface,
  CloudFunctionName,
  CloudFunctionMap,
  CloudFunctionRequestHeaders,
  CloudFunctionRequestHeadersProvider,
} from "@app/common/features/cloud-functions/services/types";
import type {
  SaveContentFunctionInput,
  SaveContentFunctionOutput,
} from "@app/common/features/page-interactions/cloud-functions/types";
import type { CommonDataClient } from "@app/common/storage/database-client-types";
import type { AiRuntimeProvider } from "@app/common/features/ai-runtime/providers";
import { MEMEX_TEST_FUNCTION_HEADERS_GLOBAL_KEY } from "./constants";
import {
  buildStreamFunctionRequestHeaders,
  filterFunctionRequestHeaders,
  getCloudFunctionUrl,
} from "./function-request";
import { MEMEX_API_KEY_HEADER } from "@app/common/features/self-hosting/endpoints";
import type { MemexCompatibilityErrorEnvelope } from "@app/common/features/self-hosting/contracts";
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
import { readJsonStream, readTextStream } from "../utils/cloud-function-stream";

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
    const globalHeaders = (
      globalThis as typeof globalThis & {
        [MEMEX_TEST_FUNCTION_HEADERS_GLOBAL_KEY]?:
          CloudFunctionRequestHeaders | CloudFunctionRequestHeadersProvider;
      }
    )[MEMEX_TEST_FUNCTION_HEADERS_GLOBAL_KEY];
    return filterFunctionRequestHeaders(
      this.deps.getFunctionRequestHeaders?.() ??
        (typeof globalHeaders === "function" ? globalHeaders() : globalHeaders),
    );
  }

  private isLocalFunctionsRuntime(): boolean {
    return isLocalRuntimeUrl(this.deps.getFunctionsUrl());
  }

  private isTransientLocalFunctionError(error: unknown): boolean {
    return this.isLocalFunctionsRuntime() && isTransientFunctionError(error);
  }

  private getResponseErrorDeps(): FunctionResponseErrorDeps & {
    isLocalRuntime: () => boolean;
  } {
    return {
      captureError: (error, options) =>
        this.deps.getServices().errorHandling.captureError(error, options),
      onCompatibilityError: (envelope) =>
        this.deps.onCompatibilityError?.(envelope),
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

  private async sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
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

  private async invokeFunction<Name extends CloudFunctionName>(
    name: Name,
    input: CloudFunctionMap[Name]["input"],
    options?: { accessToken?: string; skipJwtCheck?: boolean },
  ) {
    if (options?.skipJwtCheck && !options.accessToken) {
      return this.invokeFunctionViaDirectFetch(name, input);
    }

    return this.deps.db.functions.invoke(name, {
      body: input ?? {},
      headers: {
        ...this.getFunctionRequestHeaders(),
        ...(options?.accessToken
          ? { Authorization: `Bearer ${options.accessToken}` }
          : {}),
      },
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

  async callFunction<Input extends SaveContentFunctionInput>(
    name: "save-content-entity",
    input: Input,
    options?: {
      captureError?: boolean;
      accessToken?: string;
      skipJwtCheck?: boolean;
    },
  ): Promise<SaveContentFunctionOutput<Input>>;
  async callFunction<
    Name extends Exclude<CloudFunctionName, "save-content-entity">,
  >(
    name: Name,
    input: CloudFunctionMap[Name]["input"],
    options?: {
      captureError?: boolean;
      accessToken?: string;
      skipJwtCheck?: boolean;
    },
  ): Promise<CloudFunctionMap[Name]["output"]>;
  async callFunction(
    name: CloudFunctionName,
    input: Record<string, unknown>,
    options?: {
      captureError?: boolean;
      accessToken?: string;
      skipJwtCheck?: boolean;
    },
  ) {
    const { errorHandling } = this.deps.getServices();
    try {
      let accessToken = options?.skipJwtCheck
        ? (options?.accessToken ?? (await this.deps.getAccessToken?.()))
        : await this.resolveStreamAccessToken(options);

      const shouldPreferDirectFetch =
        this.isLocalFunctionsRuntime() &&
        Object.keys(this.getFunctionRequestHeaders()).length > 0;

      const invokeWithPreferredTransport = async () => {
        if (!shouldPreferDirectFetch) {
          return this.invokeFunction(name, input, {
            accessToken,
            skipJwtCheck: options?.skipJwtCheck,
          });
        }

        return this.invokeFunctionViaDirectFetch(name, input, {
          accessToken,
        });
      };

      let { data, error } = await invokeWithPreferredTransport();

      const shouldRetryWithRefreshedToken =
        !options?.accessToken &&
        !options?.skipJwtCheck &&
        isInvalidJwtError(error);

      if (shouldRetryWithRefreshedToken) {
        const refreshedAccessToken = await this.tryRefreshAccessToken();
        if (refreshedAccessToken) {
          accessToken = refreshedAccessToken;
          ({ data, error } = await invokeWithPreferredTransport());
        }
      }

      const localTransientRetries = 5;
      for (
        let attempt = 0;
        attempt < localTransientRetries &&
        this.isTransientLocalFunctionError(error);
        attempt++
      ) {
        await this.sleep(300 * (attempt + 1));
        ({ data, error } = await invokeWithPreferredTransport());
      }

      if (error) {
        throw error;
      }

      return data;
    } catch (error) {
      const normalizedError = await normalizeFunctionInvokeError(
        error,
        name,
        this.getResponseErrorDeps(),
      );
      if (options?.captureError) {
        errorHandling.captureError(normalizedError, {
          errorClass: "red",
          context: `[CloudFunctionsService] Function call failed: ${name}`,
        });
      }
      throw normalizedError;
    }
  }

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
      stream: readTextStream(body),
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
      stream: readJsonStream<ChunkType>(body, (error) =>
        this.isTransientLocalFunctionError(error),
      ),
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

  async warmUpFunction<Name extends CloudFunctionName>(
    name: Name,
    input: CloudFunctionMap[Name]["input"],
    options?: {
      signal?: AbortSignal;
      timeoutMs?: number;
    },
  ): Promise<void> {
    const timeoutMs = options?.timeoutMs ?? 5_000;
    if (options?.signal?.aborted) {
      return;
    }
    const controller = new AbortController();
    const onParentAbort = () => controller.abort();
    options?.signal?.addEventListener("abort", onParentAbort, {
      once: true,
    });
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const accessToken =
        name === "stream-search"
          ? await this.resolveStreamAccessToken()
          : undefined;
      if (controller.signal.aborted) return;
      const { error } = await this.invokeFunctionViaDirectFetch(name, input, {
        accessToken,
        signal: controller.signal,
      });
      if (error && !options?.signal?.aborted) {
        throw await normalizeFunctionInvokeError(
          error,
          name,
          this.getResponseErrorDeps(),
        );
      }
    } finally {
      clearTimeout(timeout);
      options?.signal?.removeEventListener("abort", onParentAbort);
    }
  }
}
