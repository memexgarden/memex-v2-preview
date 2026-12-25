import { Effect, Schedule } from "effect";
import { attempt } from "../../core/utils/attempt";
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

  trigger(input: XHistoryImportRunnerInput): Effect.Effect<void, Error> {
    return this.post(input).pipe(
      Effect.retry({
        while: (error) => error instanceof WorkerUnavailableError,
        times: 2,
        schedule: Schedule.exponential("500 millis"),
      }),
    );
  }

  private post(input: XHistoryImportRunnerInput): Effect.Effect<void, Error> {
    const { serviceUrl, authToken } = this.deps;
    if (!serviceUrl) {
      return Effect.fail(
        new Error("X history import worker URL is not configured"),
      );
    }
    return Effect.gen({ self: this }, function* () {
      const signal = yield* Effect.abortSignal;
      const response = yield* Effect.tryPromise({
        try: () =>
          this.deps.fetch(
            `${serviceUrl.replace(/\/+$/g, "")}/run/x-history-import`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
              },
              body: JSON.stringify(input),
              signal,
            },
          ),
        catch: (cause) =>
          new WorkerUnavailableError(
            "Could not reach the X history import worker",
            { cause },
          ),
      });
      if (response.ok) return;
      // The status says enough about a refusal whose text is lost.
      const text = yield* attempt(() => response.text()).pipe(
        Effect.orElseSucceed(() => ""),
      );
      const message = `X history import worker failed (${response.status}): ${text}`;
      yield* Effect.fail(
        response.status >= 500
          ? new WorkerUnavailableError(message)
          : new Error(message),
      );
    }).pipe(Effect.scoped);
  }
}
