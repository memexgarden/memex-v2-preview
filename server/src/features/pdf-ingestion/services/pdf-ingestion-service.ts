import { Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type {
  PdfAutoTagDispatchInput,
  PdfIngestionServiceInterface,
} from "../types";
import { attempt, attemptSync } from "../../core/utils/attempt";
import { backgroundWorkerServiceAuth } from "../../core/utils/background-worker-service-auth";

// Both functions answer only after they finished their work.
const DEFAULT_TIMEOUT_MS = 300_000;

export type PdfIngestionServiceConfig = {
  logger: LoggerServiceInterface;
  /** The whole HTTP base of the functions, including its path. */
  functionsUrl: string;
  backgroundWorkerServiceToken: string;
  functionsApiKey?: string;
  functionsApiKeySource?: string;
  indexTimeoutMs?: number;
  autoTagTimeoutMs?: number;
  fetchImpl?: typeof fetch;
};
export class PdfIngestionService implements PdfIngestionServiceInterface {
  private readonly functionsUrl: string;
  private readonly functionsApiKey: string;
  private readonly functionsApiKeySource: string;
  private readonly indexTimeoutMs: number;
  private readonly autoTagTimeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  constructor(private readonly deps: PdfIngestionServiceConfig) {
    this.functionsUrl = deps.functionsUrl;
    this.functionsApiKey = deps.functionsApiKey ?? "";
    this.functionsApiKeySource = deps.functionsApiKeySource ?? "none";
    this.indexTimeoutMs = deps.indexTimeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.autoTagTimeoutMs = deps.autoTagTimeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  }

  dispatchIndexContent(contentEntityId: string): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      this.deps.logger.info(
        "[pdf-ingestion-runner] index-content dispatch start",
        {
          contentEntityId,
          apiKeySource: this.functionsApiKeySource,
        },
      );
      yield* this.#invokeFunction({
        functionName: "index-content",
        payload: { content_entity_id: contentEntityId, force: true },
        timeoutMs: this.indexTimeoutMs,
      });
      this.deps.logger.info(
        "[pdf-ingestion-runner] index-content dispatch succeeded",
        { contentEntityId },
      );
    });
  }

  dispatchAutoTagContent({
    contentEntityId,
    userId,
    processingRequestId,
  }: PdfAutoTagDispatchInput): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      this.deps.logger.info(
        "[pdf-ingestion-runner] auto-tag-content dispatch start",
        {
          contentEntityId,
          userId,
          processingRequestId,
          apiKeySource: this.functionsApiKeySource,
        },
      );
      yield* this.#invokeFunction({
        functionName: "auto-tag-content",
        payload: {
          content_entity_id: contentEntityId,
          user_id: userId,
          ...(processingRequestId
            ? { processing_request_id: processingRequestId }
            : {}),
        },
        timeoutMs: this.autoTagTimeoutMs,
      });
      this.deps.logger.info(
        "[pdf-ingestion-runner] auto-tag-content dispatch succeeded",
        { contentEntityId, userId, processingRequestId },
      );
    });
  }

  #invokeFunction({
    functionName,
    payload,
    timeoutMs,
  }: {
    functionName: string;
    payload: Record<string, string | boolean>;
    timeoutMs: number;
  }): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (!this.functionsUrl) {
        return yield* Effect.fail(
          new Error("MEMEX_FUNCTIONS_URL or MEMEX_API_URL is required"),
        );
      }
      const { response, body } = yield* attempt(async (signal) => {
        const timeout = AbortSignal.timeout(
          Number.isFinite(timeoutMs) && timeoutMs > 0
            ? timeoutMs
            : DEFAULT_TIMEOUT_MS,
        );
        const response = await this.fetchImpl(
          `${this.functionsUrl}/${functionName}`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              [backgroundWorkerServiceAuth.headerName]:
                this.deps.backgroundWorkerServiceToken,
              ...(this.functionsApiKey
                ? { "x-memex-key": this.functionsApiKey }
                : {}),
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.any([signal, timeout]),
          },
        );
        return { response, body: await response.text() };
      });
      if (!response.ok) {
        return yield* Effect.fail(
          new Error(
            `${functionName} failed with status ${response.status}: ${body}`,
          ),
        );
      }
      const result = yield* attemptSync(
        () =>
          JSON.parse(body) as { success?: boolean; message?: string } | null,
      );
      if (result?.success === false) {
        return yield* Effect.fail(
          new Error(result.message ?? `${functionName} did not succeed`),
        );
      }
    });
  }
}
