import { Effect, Schedule } from "effect";
import type { NamedEntityIndexingRunnerServiceInterface } from "../types";

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_RETRIES = 3;

function startError(status: number, body: string): Error {
  return new Error(
    `Failed to start named entity indexing (status ${status}): ${body}`,
  );
}

export class HttpNamedEntityIndexingRunnerService implements NamedEntityIndexingRunnerServiceInterface {
  constructor(
    private readonly deps: { serviceUrl: string; authToken?: string },
  ) {}

  start(input: { jobId: string }): Effect.Effect<void, unknown> {
    const serviceUrl = this.deps.serviceUrl.replace(/\/+$/g, "");
    if (!serviceUrl) {
      return Effect.fail(
        new Error("Named entity indexing worker URL is not configured"),
      );
    }
    const authToken = this.deps.authToken?.trim();
    return Effect.tryPromise({
      try: async (signal) => {
        const response = await fetch(
          `${serviceUrl}/run/named-entity-indexing`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
            },
            body: JSON.stringify(input),
            signal,
          },
        );
        const { status } = response;
        const body = await response.text();
        if (status >= 500) throw startError(status, body);
        return { isAccepted: response.ok, status, body };
      },
      catch: (error) => error,
    }).pipe(
      Effect.timeout(REQUEST_TIMEOUT_MS),
      Effect.retry({
        times: MAX_RETRIES,
        schedule: Schedule.exponential("500 millis"),
      }),
      Effect.flatMap(({ isAccepted, status, body }) =>
        isAccepted ? Effect.void : Effect.fail(startError(status, body)),
      ),
    );
  }
}
