import { Effect, Fiber } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import type {
  AiExecutionEvent,
  AiExecutionStartRequest,
} from "../services/types";
import {
  assertOk,
  createRuntimeError,
  isProxyFailure,
  readErrorCode,
  readNdjsonStream,
} from "./provider-runtime-response";

const SUMMARY_ADMISSION_TIMEOUT_MS = 120_000;

interface ProviderExecutionParams {
  request: AiExecutionStartRequest;
  signal?: AbortSignal;
  start(signal: AbortSignal): Promise<Response>;
  openStream(executionId: string): Promise<Response>;
  /** Reports its own failure. */
  cancel(executionId: string): Effect.Effect<void>;
}

type StartAnswer =
  | { type: "accepted"; executionId: string }
  | { type: "capacity_full"; retryAfter: string | null }
  | { type: "refused"; error: unknown }
  /** The runtime can have accepted the start. */
  | { type: "unknown"; error: unknown };

function attempt<Result>(
  work: (signal: AbortSignal) => Promise<Result>,
): Effect.Effect<Result, unknown> {
  return Effect.tryPromise({ try: work, catch: (error) => error });
}

/** Fails with the reason of the signal, which an interruption would lose. */
function untilAborted<Result, Failure>(
  signal: AbortSignal | undefined,
  work: Effect.Effect<Result, Failure>,
): Effect.Effect<Result, unknown> {
  if (!signal) return work;
  const aborted = Effect.callback<never, unknown>((resume) => {
    const abort = () => resume(Effect.fail(signal.reason));
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    return Effect.sync(() => signal.removeEventListener("abort", abort));
  });
  return Effect.raceFirst(aborted, work);
}

function sendStart(
  params: ProviderExecutionParams,
): Effect.Effect<StartAnswer> {
  return Effect.gen(function* () {
    const response = yield* attempt((signal) => params.start(signal));
    if (!response.ok) {
      const body = yield* attempt(() => response.text()).pipe(
        Effect.orElseSucceed(() => ""),
      );
      if (isProxyFailure(response)) {
        return yield* Effect.fail(createRuntimeError(response.status, body));
      }
      return params.request.taskKind === "content_summary" &&
        response.status === 429 &&
        readErrorCode(body) === "execution_capacity_full"
        ? ({
            type: "capacity_full",
            retryAfter: response.headers.get("Retry-After"),
          } as const)
        : ({
            type: "refused",
            error: createRuntimeError(response.status, body),
          } as const);
    }
    const body = (yield* attempt(() => response.json())) as {
      execution?: { id?: string };
    };
    const executionId = body.execution?.id?.trim();
    if (!executionId) {
      return yield* Effect.fail(
        new Error("Provider runtime did not return an execution ID"),
      );
    }
    return { type: "accepted", executionId } as const;
  }).pipe(
    Effect.catch((error) =>
      Effect.succeed({ type: "unknown", error } as const),
    ),
  );
}

/**
 * Cancels the run of a start whose caller has left. The runtime knows a run
 * for certain only after it has saved it. So this waits for the answer to the
 * start, up to the time limit of a summary. It remembers an earlier cancel
 * command only in one process and for a limited time.
 */
function cancelAbandonedStart(
  params: ProviderExecutionParams,
  start: Fiber.Fiber<StartAnswer>,
): Effect.Effect<void> {
  return Effect.gen(function* () {
    const answer = yield* untilAborted(
      AbortSignal.timeout(SUMMARY_ADMISSION_TIMEOUT_MS),
      Fiber.join(start),
    ).pipe(
      Effect.catch((error) =>
        Fiber.interrupt(start).pipe(
          Effect.as({ type: "unknown", error } as const),
        ),
      ),
    );
    if (answer.type === "accepted") yield* params.cancel(answer.executionId);
    if (answer.type === "unknown")
      yield* params.cancel(params.request.executionId);
  });
}

/** Starts the run once, and waits while the runtime has no place for it. */
function admitExecution(
  params: ProviderExecutionParams,
): Effect.Effect<string, unknown> {
  return Effect.gen(function* () {
    const { executionId } = params.request;
    const timeout =
      params.request.taskKind === "content_summary"
        ? AbortSignal.timeout(SUMMARY_ADMISSION_TIMEOUT_MS)
        : undefined;
    const signal =
      timeout && params.signal
        ? combineSignals(params.signal, timeout)
        : (timeout ?? params.signal);
    const admissionStartedAt = Date.now();
    let waitedForCapacity = false;
    while (true) {
      if (signal?.aborted) return yield* Effect.fail(signal.reason);
      // Detached, because an aborted start can still be accepted. Its answer
      // then names the paid run that must stop.
      const start = yield* Effect.forkDetach(sendStart(params), {
        startImmediately: true,
      });
      const answer = yield* untilAborted(signal, Fiber.join(start)).pipe(
        Effect.onError(() =>
          Effect.forkDetach(cancelAbandonedStart(params, start)),
        ),
      );
      if (answer.type === "accepted") {
        if (waitedForCapacity) {
          console.warn("[provider-runtime] summary_capacity_admitted", {
            executionId,
            waitedMs: Date.now() - admissionStartedAt,
          });
        }
        return answer.executionId;
      }
      if (answer.type === "unknown") {
        yield* Effect.forkDetach(params.cancel(executionId));
      }
      if (answer.type !== "capacity_full") {
        return yield* Effect.fail(answer.error);
      }
      // Admission was refused before any execution record was created.
      // Retry the same request, not the provider execution or credentials.
      if (!waitedForCapacity) {
        console.warn("[provider-runtime] summary_capacity_wait", {
          executionId,
        });
        waitedForCapacity = true;
      }
      const retryAfterSeconds = Number(answer.retryAfter);
      const delayMs =
        (Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
          ? Math.min(retryAfterSeconds, 30) * 1000
          : 5000) +
        Math.random() * 1000;
      yield* untilAborted(signal, Effect.sleep(delayMs));
    }
  });
}

/**
 * Runs one execution and gives its events. A caller that leaves before the last
 * event, at any step, stops the run with one cancel command and does not wait
 * for that command.
 */
export function runProviderExecution(
  params: ProviderExecutionParams,
): Effect.Effect<AsyncIterable<AiExecutionEvent>, unknown> {
  return Effect.gen(function* () {
    const { signal } = params;
    const executionId = yield* admitExecution(params);
    let ended = false;
    const end = () => {
      ended = true;
      signal?.removeEventListener("abort", cancelOnce);
    };
    const cancelOnce = () => {
      if (ended) return;
      end();
      void runBoundaryEffect(params.cancel(executionId));
    };
    signal?.addEventListener("abort", cancelOnce, { once: true });
    return yield* Effect.gen(function* () {
      if (signal?.aborted) return yield* Effect.fail(signal.reason);
      const response = yield* attempt(() => params.openStream(executionId));
      yield* attempt(() => assertOk(response));
      return readNdjsonStream<AiExecutionEvent>(response, {
        onValue: ({ type }) => {
          if (type === "completed" || type === "error") end();
        },
        onEnd: cancelOnce,
      });
    }).pipe(Effect.onError(() => Effect.sync(cancelOnce)));
  });
}
