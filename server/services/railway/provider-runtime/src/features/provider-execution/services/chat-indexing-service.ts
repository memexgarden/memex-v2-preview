import type { ChatIndexingServiceInterface } from "./types";

const REQUEST_TIMEOUT_MS = 10_000;
const MAX_ATTEMPTS = 3;

/** Asks the functions server to bring the search index of a chat up to date. */
export class ChatIndexingService implements ChatIndexingServiceInterface {
  private readonly pending = new Set<Promise<void>>();

  constructor(
    private readonly deps: {
      fetch: typeof fetch;
      apiUrl: string;
      internalServiceToken: string;
      retryDelayMs?: number;
    },
  ) {}

  start(params: { userId: string; threadId: string }): void {
    const request = this.requestWithRetries(params).catch((error: unknown) => {
      // The answer is already saved, so the execution must not fail.
      console.error("Chat indexing request failed", {
        threadId: params.threadId,
        error: error instanceof Error ? error.message : String(error),
      });
    });
    this.pending.add(request);
    void request.finally(() => this.pending.delete(request));
  }

  async settled(): Promise<void> {
    await Promise.all(this.pending);
  }

  private async requestWithRetries(params: {
    userId: string;
    threadId: string;
  }): Promise<void> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.request(params);
      } catch (error) {
        if (attempt >= MAX_ATTEMPTS) throw error;
        const delayMs = (this.deps.retryDelayMs ?? 500) * 2 ** (attempt - 1);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }

  private async request(params: {
    userId: string;
    threadId: string;
  }): Promise<void> {
    const response = await this.deps.fetch(
      `${this.deps.apiUrl}/api/v1/functions/index-chat-thread`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-provider-runtime-token": this.deps.internalServiceToken,
          "x-memex-user-id": params.userId,
        },
        body: JSON.stringify({ threadId: params.threadId }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );
    await response.body?.cancel();
    if (!response.ok) {
      throw new Error(`Chat indexing returned HTTP ${response.status}`);
    }
  }
}
