import type { Effect } from "effect";
import type {
  OutboundRequestOptions,
  SafeOutboundBytesResponse,
  SafeOutboundResponse,
} from "../utils/outbound-request-safety";

export interface EdgeRuntimeServiceInterface {
  getWaitUntil(): ((promise: Promise<unknown>) => void) | null;
}

export type OwnedWorkResult<Result> =
  { acquired: true; result: Result } | { acquired: false };

/** Tells work that is in progress from work that a stopped process left. */
export interface WorkOwnershipServiceInterface {
  /** Does the work and marks the key as live in every process until it ends. */
  hold<A, E, R>(
    key: string,
    work: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E, R>;
  /** Does the work only when no process holds the key. Recovery uses this. */
  runIfFree<A, E, R>(
    key: string,
    work: Effect.Effect<A, E, R>,
  ): Effect.Effect<OwnedWorkResult<A>, unknown, R>;
  /**
   * Waits until no other process holds the key. During a deploy, recovery waits
   * so for the process that is stopping. Read the item again afterwards.
   */
  waitUntilFree(key: string): Effect.Effect<void, unknown>;
}

export interface CloudFunctionServiceInterface {
  invoke(
    functionName: string,
    body: unknown,
    options?: { headers?: Record<string, string> },
  ): Promise<unknown>;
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

/**
 * Sends one request hop to already-validated addresses. Runtimes that can bind
 * a connection to those addresses install one with
 * `setSafeOutboundTransport`; elsewhere `fetch` resolves the name again, and
 * only a network egress rule stops DNS rebinding.
 */
export type SafeOutboundTransport = (
  url: URL,
  init: RequestInit,
  addresses: readonly string[],
) => Promise<Response>;

export interface SafeOutboundRequestServiceInterface {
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
