import type { Effect } from "effect";
import type { MemexPrices } from "@app/common/features/memex-services/prices";
import type {
  ConnectSelfHostedInstanceInput,
  MemexServicesAccount,
} from "@app/common/features/memex-services/contracts";
import type { EmbeddingResponse } from "../open-router/types";
import type { FetchedSocialContent } from "@app/common/features/content-api/types";
import type {
  MemexServicesOpenRouterResponse,
  MemexServicesCredential,
  MemexServicesEmbeddingInput,
  MemexServicesErrorCode,
  MemexServicesOpenRouterPath,
} from "@app/common/features/memex-services/types";

export interface MemexPricesServiceInterface {
  fetchPrices(): Effect.Effect<MemexPrices, Error>;
}

export interface MemexServicesLogicInterface {
  connect(
    userId: string,
    input: ConnectSelfHostedInstanceInput,
  ): Effect.Effect<MemexServicesAccount, unknown>;
  execute(
    caller: MemexServicesCaller,
    payload: unknown,
  ): Effect.Effect<
    | MemexServicesAccount
    | EmbeddingResponse
    | FetchedSocialContent
    | MemexServicesOpenRouterResponse,
    unknown
  >;
}

/** Who asks: a connected instance by its token, or an account by the API key that the function wrapper resolved. */
export type MemexServicesCaller =
  | { kind: "instance-token"; token: string | null }
  | { kind: "api-key"; userId: string | null };

/** The account calls of memex.garden for the credential that the client was made with. */
export interface MemexServicesClientInterface {
  getAccount(signal: AbortSignal): Effect.Effect<MemexServicesAccount, unknown>;
  disconnect(signal: AbortSignal): Effect.Effect<void, unknown>;
}

export const MEMEX_SERVICES_ERRORS = {
  MEMEX_SERVICES_NOT_CONNECTED: {
    httpStatus: 401,
    message: "This Memex server is not connected to a memex.garden account",
  },
  MEMEX_SERVICES_INSUFFICIENT_CREDITS: {
    httpStatus: 402,
    message: "The connected memex.garden account has no credits left",
  },
} satisfies Record<
  MemexServicesErrorCode,
  { httpStatus: number; message: string }
>;

/** Thrown on memex.garden, and again on the instance that gets the response. */
export class MemexServicesError extends Error {
  readonly httpStatus: number;

  constructor(readonly errorCode: MemexServicesErrorCode) {
    super(MEMEX_SERVICES_ERRORS[errorCode].message);
    this.name = "MemexServicesError";
    this.httpStatus = MEMEX_SERVICES_ERRORS[errorCode].httpStatus;
  }
}

/** Embeddings paid with the credits of the memex.garden account whose credential the caller read. */
export interface MemexServicesEmbeddings {
  requestEmbeddings(
    credential: MemexServicesCredential | null,
    input: MemexServicesEmbeddingInput,
    signal: AbortSignal,
  ): Effect.Effect<EmbeddingResponse, unknown>;
}

/** OpenRouter calls paid with the credits of the memex.garden account whose credential the caller read. */
export interface MemexServicesOpenRouter {
  request(
    credential: MemexServicesCredential | null,
    path: MemexServicesOpenRouterPath,
    body: Record<string, unknown>,
    signal?: AbortSignal,
  ): Effect.Effect<MemexServicesOpenRouterResponse, unknown>;
}
