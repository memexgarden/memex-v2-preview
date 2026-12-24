import type { AutoTaggingRetryServiceInterface } from "./types";

// The functions server selects the failed items before it answers.
const REQUEST_TIMEOUT_MS = 120_000;
const MAX_ATTEMPTS = 3;

/**
 * Asks the functions server to repeat the auto-tagging of a user that failed
 * for want of a connection.
 */
export class AutoTaggingRetryService implements AutoTaggingRetryServiceInterface {
  private readonly pending = new Set<Promise<void>>();

  constructor(
    private readonly deps: {
      fetch: typeof fetch;
      apiUrl: string;
      internalServiceToken: string;
      retryDelayMs?: number;
    },
  ) {}

  start(connection: { id: string; userId: string }): void {
    const request = this.requestWithRetries(connection.userId).catch(
      (error: unknown) => {
        // The connection is already saved, so the login must not fail.
        console.error("Auto-tagging retry after a connection failed", {
          connectionId: connection.id,
          error: error instanceof Error ? error.message : String(error),
        });
      },
    );
    this.pending.add(request);
    void request.finally(() => this.pending.delete(request));
  }

  hasActiveWork(): boolean {
    return this.pending.size > 0;
  }

  async settled(): Promise<void> {
    await Promise.all(this.pending);
  }

  private async requestWithRetries(userId: string): Promise<void> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.request(userId);
      } catch (error) {
        if (attempt >= MAX_ATTEMPTS) throw error;
        const delayMs = (this.deps.retryDelayMs ?? 500) * 2 ** (attempt - 1);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }

  private async request(userId: string): Promise<void> {
    const response = await this.deps.fetch(
      `${this.deps.apiUrl}/api/v1/functions/retry-connection-failed-auto-tagging`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-provider-runtime-token": this.deps.internalServiceToken,
          "x-memex-user-id": userId,
        },
        body: "{}",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );
    await response.body?.cancel();
    if (!response.ok) {
      throw new Error(`Auto-tagging retry returned HTTP ${response.status}`);
    }
  }
}
