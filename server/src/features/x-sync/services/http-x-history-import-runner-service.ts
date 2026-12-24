import { Effect, Schedule } from "effect";
import type {
  XHistoryImportRunnerInput,
  XHistoryImportRunnerServiceInterface,
} from "../types";
import { WorkerUnavailableError } from "../utils/worker-unavailable-error";

export class HttpXHistoryImportRunnerService implements XHistoryImportRunnerServiceInterface {
  constructor(
    private readonly deps: {
      fetch: typeof globalThis.fetch;
      serviceUrl: string;
      authToken: string;
    },
  ) {}

  trigger(input: XHistoryImportRunnerInput): Effect.Effect<void, unknown> {
    return Effect.tryPromise({
      try: (signal) => this.post(input, signal),
      catch: (error) => error,
    }).pipe(
      Effect.retry({
        while: (error) => error instanceof WorkerUnavailableError,
        times: 2,
        schedule: Schedule.exponential("500 millis"),
      }),
    );
  }

  private async post(
    input: XHistoryImportRunnerInput,
    signal: AbortSignal,
  ): Promise<void> {
    const { serviceUrl, authToken } = this.deps;
    if (!serviceUrl) {
      throw new Error("X history import worker URL is not configured");
    }
    const response = await this.deps
      .fetch(`${serviceUrl.replace(/\/+$/g, "")}/run/x-history-import`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify(input),
        signal,
      })
      .catch((cause: unknown) => {
        throw new WorkerUnavailableError(
          "Could not reach the X history import worker",
          { cause },
        );
      });
    if (response.ok) {
      return;
    }
    const message = `X history import worker failed (${response.status}): ${await response.text()}`;
    throw response.status >= 500
      ? new WorkerUnavailableError(message)
      : new Error(message);
  }
}
