import type { Effect } from "effect";
import type {
  ObjectStorageResult,
  ObjectStorageServiceInterface,
} from "@app/common/features/object-storage/types";
import type {
  OutboundRequestOptions,
  SafeOutboundBytesResponse,
  SafeOutboundResponse,
} from "../utils/outbound-request-safety";

export interface EdgeRuntimeServiceInterface {
  getWaitUntil(): ((promise: Promise<unknown>) => void) | null;
}

export interface CloudFunctionServiceInterface {
  invoke(
    functionName: string,
    body: unknown,
    options?: { headers?: Record<string, string> },
  ): Effect.Effect<unknown, unknown>;
  callInternal<Output = unknown>(
    options: InternalCallCloudFunctionOptions,
  ): Promise<Output>;
}

export interface InternalCallCloudFunctionOptions {
  functionName: string;
  data: unknown;
  region?: string;
  includeServiceRoleAuth?: boolean;
  headers?: Record<string, string>;
}

export type SafeOutboundTransportEffect = (
  url: URL,
  init: RequestInit,
  addresses: readonly string[],
) => Effect.Effect<Response, unknown>;

/**
 * Sends one request hop to already-validated addresses. Runtimes that can bind
 * a connection to those addresses install one with
 * `setSafeOutboundTransport`; elsewhere `fetch` resolves the name again, and
 * only a network egress rule stops DNS rebinding.
 */
export type SafeOutboundTransport = ((
  url: URL,
  init: RequestInit,
  addresses: readonly string[],
) => Promise<Response>) & {
  readonly effect?: SafeOutboundTransportEffect;
};

export interface SafeOutboundRequestServiceInterface {
  fetchTextEffect(
    rawUrl: string | URL,
    options?: OutboundRequestOptions,
  ): Effect.Effect<SafeOutboundResponse, unknown>;
  fetchBytesEffect(
    rawUrl: string | URL,
    options?: OutboundRequestOptions,
  ): Effect.Effect<SafeOutboundBytesResponse, unknown>;
  /**
   * Returns a lazy Effect producing a `Response` whose `url` is the final hop
   * and whose body enforces the byte limit and total deadline while it is read.
   */
  fetchResponseEffect(
    rawUrl: string | URL,
    options?: OutboundRequestOptions,
  ): Effect.Effect<Response, unknown>;
  assertAllowedDestinationEffect(
    rawUrl: string | URL,
    options?: OutboundRequestOptions,
  ): Effect.Effect<void, unknown>;
  fetchText(
    rawUrl: string | URL,
    options?: OutboundRequestOptions,
  ): Promise<SafeOutboundResponse>;
  fetchBytes(
    rawUrl: string | URL,
    options?: OutboundRequestOptions,
  ): Promise<SafeOutboundBytesResponse>;
  /**
   * Returns a `Response` whose `url` is the final hop and whose body enforces
   * the byte limit and total deadline while it is read.
   */
  fetchResponse(
    rawUrl: string | URL,
    options?: OutboundRequestOptions,
  ): Promise<Response>;
  assertAllowedDestination(
    rawUrl: string | URL,
    options?: OutboundRequestOptions,
  ): Promise<void>;
}

export interface AssemblyAIServiceInterface {
  transcribeAudioFile(
    audioUrl: string,
    options: { maxDurationSeconds: number },
  ): Promise<{
    transcript: Array<{
      offset: string;
      text: string;
      duration: number;
    }>;
    transcriptText: string;
  }>;
  transcribeAudioBuffer(
    audioBuffer: Buffer,
    options: { maxDurationSeconds: number },
  ): Promise<{
    transcript: Array<{
      offset: string;
      text: string;
      duration: number;
    }>;
    transcriptText: string;
  }>;
  getTranscriptStatus(transcriptId: string): Promise<unknown>;
}

/** Object storage with reads that an Effect can interrupt. */
export interface BackendObjectStorageServiceInterface extends ObjectStorageServiceInterface {
  downloadEffect(
    params: Parameters<ObjectStorageServiceInterface["download"]>[0],
  ): Effect.Effect<ObjectStorageResult<Blob>, unknown>;
  createSignedUrlEffect(
    params: Parameters<ObjectStorageServiceInterface["createSignedUrl"]>[0],
  ): Effect.Effect<ObjectStorageResult<{ signedUrl: string }>, unknown>;
}
