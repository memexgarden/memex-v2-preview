import { Effect, Fiber } from "effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TypeSafeApiError } from "../utils/type-safe-api-error";
import { TypeSafeService } from "./type-safe-service";

const EVALUATION = {
  model: "jev-1",
  answers: { isRecipe: { type: "noul", noul: 0.9 } },
  usage: { input_tokens: 12, output_tokens: 1 },
};
const questions = {
  isRecipe: { type: "noul", instructions: "Is this a recipe?" },
} as const;

/** TypeSafe answers in this order. It leaves a request without one open. */
function openTypeSafe(answers: Array<() => Response>) {
  const startedAt: number[] = [];
  const signals: Array<AbortSignal | null | undefined> = [];
  const retries: Array<[number, number]> = [];
  const service = new TypeSafeService({
    apiKey: "key",
    onRetry: (error, attempt) => void retries.push([error.status, attempt]),
    fetch: (_url, init) => {
      const answer = answers[startedAt.length];
      startedAt.push(Date.now());
      signals.push(init?.signal);
      if (answer) return Promise.resolve(answer());
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(init.signal!.reason),
        );
      });
    },
  });
  return { service, startedAt, signals, retries };
}

const evaluated = () => Response.json(EVALUATION);
const refused = (status: number, retryAfter?: string) => () =>
  new Response("busy", {
    status,
    headers: retryAfter ? { "Retry-After": retryAfter } : {},
  });

async function outcomeAfter(ms: number, work: Effect.Effect<unknown, unknown>) {
  let outcome: unknown = "still waiting";
  void Effect.runPromise(work).then(
    (value) => (outcome = value),
    (error: unknown) => (outcome = error),
  );
  await vi.advanceTimersByTimeAsync(ms);
  return outcome;
}

beforeEach(() => vi.useFakeTimers({ now: 0 }));
afterEach(() => vi.useRealTimers());

it("waits as long as TypeSafe asks and then tries again", async () => {
  const { service, startedAt, retries } = openTypeSafe([
    refused(429, "7"),
    refused(529),
    evaluated,
  ]);

  expect(
    await outcomeAfter(20_000, service.evaluate({ state: "text", questions })),
  ).toEqual(EVALUATION);

  expect(startedAt.slice(0, 2)).toEqual([0, 7_000]);
  expect(startedAt[2]! - startedAt[1]!).toBeGreaterThanOrEqual(1_000);
  expect(startedAt[2]! - startedAt[1]!).toBeLessThanOrEqual(1_250);
  expect(retries).toEqual([
    [429, 1],
    [529, 2],
  ]);
});

it.each([
  ["a refusal that a retry cannot change", [refused(400), evaluated], 400, 1],
  [
    "a wait that is longer than the time limit",
    [refused(429, "60"), evaluated],
    429,
    1,
  ],
  [
    "the third refusal",
    [refused(429), refused(429), refused(529), evaluated],
    529,
    3,
  ],
])("ends with %s", async (_name, answers, status, requests) => {
  const { service, startedAt, retries } = openTypeSafe(answers);

  const failure = await outcomeAfter(
    20_000,
    service.evaluate({ state: "text", questions }),
  );

  expect(failure).toBeInstanceOf(TypeSafeApiError);
  expect(failure).toMatchObject({ status });
  expect(startedAt).toHaveLength(requests);
  expect(retries).toHaveLength(requests - 1);
});

it("stops the request at the time limit of all attempts together", async () => {
  const { service, startedAt, signals } = openTypeSafe([refused(429, "4")]);

  expect(
    await outcomeAfter(
      5_000,
      service.evaluate({ state: "text", questions, timeoutMs: 5_000 }),
    ),
  ).toEqual(new Error("TypeSafe evaluation timed out after 5000ms"));

  expect(startedAt).toEqual([0, 4_000]);
  expect(signals[1]?.aborted).toBe(true);
});

it("aborts a request whose answer stops before its end", async () => {
  const { service, signals } = openTypeSafe([
    () => new Response(new ReadableStream()),
  ]);

  expect(
    await outcomeAfter(30_000, service.evaluate({ state: "text", questions })),
  ).toEqual(new Error("TypeSafe evaluation timed out after 30000ms"));
  expect(signals[0]?.aborted).toBe(true);
});

it.each([
  ["a request", []],
  ["the wait for the next attempt", [refused(429, "4"), evaluated]],
])("ends %s when the caller stops", async (_name, answers) => {
  const { service, startedAt, signals } = openTypeSafe(answers);
  const caller = Effect.runFork(service.evaluate({ state: "text", questions }));
  await vi.advanceTimersByTimeAsync(1_000);

  await Effect.runPromise(Fiber.interrupt(caller));

  expect(signals[0]?.aborted).toBe(answers.length === 0);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(startedAt).toHaveLength(1);
});
