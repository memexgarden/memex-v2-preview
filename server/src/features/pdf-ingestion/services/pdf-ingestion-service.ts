import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type {
  PdfAutoTagDispatchInput,
  PdfDispatchOptions,
  PdfIngestionServiceInterface,
} from "../types";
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

  async dispatchIndexContent(
    contentEntityId: string,
    { signal }: PdfDispatchOptions = {},
  ) {
    this.deps.logger.info(
      "[pdf-ingestion-runner] index-content dispatch start",
      {
        contentEntityId,
        apiKeySource: this.functionsApiKeySource,
      },
    );
    const payload = {
      content_entity_id: contentEntityId,
      force: true,
    };
    const response = await this.#invokeFunction({
      functionName: "index-content",
      payload,
      timeoutMs: this.indexTimeoutMs,
      signal,
    });

    await this.#assertSucceeded("index-content", response);
    this.deps.logger.info(
      "[pdf-ingestion-runner] index-content dispatch succeeded",
      { contentEntityId },
    );
  }

  async dispatchAutoTagContent(
    { contentEntityId, userId, processingRequestId }: PdfAutoTagDispatchInput,
    { signal }: PdfDispatchOptions = {},
  ) {
    this.deps.logger.info(
      "[pdf-ingestion-runner] auto-tag-content dispatch start",
      {
        contentEntityId,
        userId,
        processingRequestId,
        apiKeySource: this.functionsApiKeySource,
      },
    );
    const response = await this.#invokeFunction({
      functionName: "auto-tag-content",
      payload: {
        content_entity_id: contentEntityId,
        user_id: userId,
        ...(processingRequestId
          ? { processing_request_id: processingRequestId }
          : {}),
      },
      timeoutMs: this.autoTagTimeoutMs,
      signal,
    });

    await this.#assertSucceeded("auto-tag-content", response);
    this.deps.logger.info(
      "[pdf-ingestion-runner] auto-tag-content dispatch succeeded",
      { contentEntityId, userId, processingRequestId },
    );
  }

  async #assertSucceeded(functionName: string, response: Response) {
    const body = await response.text();
    if (!response.ok) {
      throw new Error(
        `${functionName} failed with status ${response.status}: ${body}`,
      );
    }
    const result = JSON.parse(body) as {
      success?: boolean;
      message?: string;
    } | null;
    if (result?.success === false) {
      throw new Error(result.message ?? `${functionName} did not succeed`);
    }
  }

  async #invokeFunction({
    functionName,
    payload,
    timeoutMs,
    signal,
  }: {
    functionName: string;
    payload: Record<string, string | boolean>;
    timeoutMs: number;
    signal?: AbortSignal;
  }) {
    const timeout = AbortSignal.timeout(
      Number.isFinite(timeoutMs) && timeoutMs > 0
        ? timeoutMs
        : DEFAULT_TIMEOUT_MS,
    );
    if (!this.functionsUrl) {
      throw new Error("MEMEX_FUNCTIONS_URL or MEMEX_API_URL is required");
    }
    return this.fetchImpl(`${this.functionsUrl}/${functionName}`, {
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
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  }
}
