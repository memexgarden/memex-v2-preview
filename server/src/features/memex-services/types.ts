import type { Effect } from "effect";
import type { MemexPrices } from "@app/common/features/memex-services/prices";
import type {
  ConnectSelfHostedInstanceInput,
  MemexServicesAccount,
  MemexServicesOpenRouterResponse,
} from "@app/common/features/memex-services/contracts";
import type { EmbeddingResponse } from "../open-router/types";
import type { FetchedSocialContent } from "@app/common/features/content-api/types";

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
