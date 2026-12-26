import { Effect, Schedule } from "effect";

// An idle self-hosted worker starts when the request arrives.
const REQUEST_TIMEOUT = "30 seconds";
const MAX_RETRIES = 3;

export class WorkerRunRequestError extends Error {
  readonly name = "WorkerRunRequestError";

  constructor(
    message: string,
    readonly transient: boolean,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/** Hands one item to a runner. Succeeds when the workers accepted it. */
export function requestWorkerRun(params: {
  serviceUrl: string | undefined;
  authToken: string | undefined;
  runnerName: string;
  payload: unknown;
}): Effect.Effect<void, WorkerRunRequestError> {
  const { runnerName, payload } = params;
  const serviceUrl = params.serviceUrl?.trim().replace(/\/+$/g, "");
  if (!serviceUrl) {
    return Effect.fail(
      new WorkerRunRequestError(
        `The background workers URL for ${runnerName} is not configured`,
        false,
      ),
    );
  }
  const authToken = params.authToken?.trim();
  return Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(`${serviceUrl}/run/${runnerName}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify(payload),
        signal,
      });
      const body = await response.text();
      if (response.ok) return;
      throw new WorkerRunRequestError(
        `The background workers did not start ${runnerName} (status ${response.status}): ${body}`,
        response.status >= 500 || response.status === 429,
      );
    },
    catch: (error) =>
      error instanceof WorkerRunRequestError
        ? error
        : new WorkerRunRequestError(
            `The background workers are not reachable for ${runnerName}: ${error instanceof Error ? error.message : String(error)}`,
            true,
            { cause: error },
          ),
  }).pipe(
    Effect.timeoutOrElse({
      duration: REQUEST_TIMEOUT,
      orElse: () =>
        Effect.fail(
          new WorkerRunRequestError(
            `The background workers did not answer in time for ${runnerName}`,
            true,
          ),
        ),
    }),
    Effect.retry({
      while: (error) => error.transient,
      times: MAX_RETRIES,
      schedule: Schedule.exponential("500 millis"),
    }),
  );
}
