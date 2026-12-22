import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { Client } from "pg";
import type {
  PdfAutoTagDispatchInput,
  PdfIngestionServiceInterface,
} from "../types";
import { resolveFunctionsEndpoint } from "@app/common/features/cloud-functions/services/function-endpoint";
import { backgroundWorkerServiceAuth } from "../../core/handlers/background-worker-service-auth";

export type PdfIngestionServiceConfig = {
  logger: LoggerServiceInterface;
  functionsBaseUrl: string;
  functionsUrl?: string;
  backgroundWorkerServiceToken: string;
  functionsApiKey?: string;
  functionsApiKeySource?: string;
  indexTimeoutMs?: number;
  autoTagTimeoutMs?: number;
  fetchImpl?: typeof fetch;
  createPgClient?: () => Client;
};
export class PdfIngestionService implements PdfIngestionServiceInterface {
  private readonly functionsUrl: string;
  private readonly functionsApiKey: string;
  private readonly functionsApiKeySource: string;
  private readonly indexTimeoutMs: number;
  private readonly autoTagTimeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  constructor(private readonly deps: PdfIngestionServiceConfig) {
    this.functionsUrl = resolveFunctionsEndpoint(
      deps.functionsBaseUrl,
      deps.functionsUrl,
    );
    this.functionsApiKey = deps.functionsApiKey ?? "";
    this.functionsApiKeySource = deps.functionsApiKeySource ?? "none";
    this.indexTimeoutMs = deps.indexTimeoutMs ?? 15_000;
    this.autoTagTimeoutMs = deps.autoTagTimeoutMs ?? 15_000;
    this.fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  }

  async dispatchIndexContent(contentEntityId: string) {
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
    });

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      this.deps.logger.error(
        "[pdf-ingestion-runner] index-content dispatch failed",
        { status: response.status, contentEntityId, body },
      );
      return;
    }
    this.deps.logger.info(
      "[pdf-ingestion-runner] index-content dispatch succeeded",
      { contentEntityId },
    );
  }

  async dispatchAutoTagContent({
    contentEntityId,
    userId,
    processingRequestId,
  }: PdfAutoTagDispatchInput) {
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
    });

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      this.deps.logger.error(
        "[pdf-ingestion-runner] auto-tag-content dispatch failed",
        {
          status: response.status,
          contentEntityId,
          userId,
          processingRequestId,
          body,
        },
      );
      return;
    }
    this.deps.logger.info(
      "[pdf-ingestion-runner] auto-tag-content dispatch succeeded",
      { contentEntityId, userId, processingRequestId },
    );
  }

  async startNotifications({
    channel,
    onNotification,
    onError,
    onEnd,
  }: {
    channel: string;
    onNotification(payload: string): void;
    onError(error: Error): void;
    onEnd(): void;
  }) {
    if (!this.deps.createPgClient) {
      throw new Error("PDF ingestion notification client is not configured");
    }
    const client = this.deps.createPgClient();
    client.on("error", onError);
    client.on("end", onEnd);
    client.on("notification", (event) => {
      if (event?.channel === channel) {
        onNotification(event.payload?.trim() || "");
      }
    });
    await client.connect();
    await client.query(`LISTEN ${channel}`);
    return () => client.end();
  }

  startInterval(callback: () => void, intervalMs: number) {
    return setInterval(callback, intervalMs);
  }

  stopInterval(handle: ReturnType<typeof setInterval>) {
    clearInterval(handle);
  }

  async #invokeFunction({
    functionName,
    payload,
    timeoutMs,
  }: {
    functionName: string;
    payload: Record<string, string | boolean>;
    timeoutMs: number;
  }) {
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
      signal: AbortSignal.timeout(
        Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 15_000,
      ),
    });
  }
}
