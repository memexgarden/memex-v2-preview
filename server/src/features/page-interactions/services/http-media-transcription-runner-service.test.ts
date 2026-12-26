import { Effect } from "effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HttpMediaTranscriptionRunnerService } from "./http-media-transcription-runner-service";

const input = { contentEntityId: "post", requestIds: ["a"] };
const service = new HttpMediaTranscriptionRunnerService({
  serviceUrl: "http://workers.test/",
  authToken: "token",
});

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function stubFetch(answers: Array<() => Response>) {
  const fetchFn = vi.fn(async (_url: string, _init: RequestInit) =>
    answers[Math.min(fetchFn.mock.calls.length, answers.length) - 1]!(),
  );
  vi.stubGlobal("fetch", fetchFn);
  return fetchFn;
}

async function trigger() {
  const outcome = Effect.runPromise(service.trigger(input)).then(
    () => "accepted",
    (error: Error) => error.message,
  );
  await vi.runAllTimersAsync();
  return outcome;
}

it("calls again while the worker starts", async () => {
  const fetchFn = stubFetch([
    () => {
      throw new TypeError("fetch failed");
    },
    () => new Response("starting", { status: 503 }),
    () => new Response("{}", { status: 202 }),
  ]);

  expect(await trigger()).toBe("accepted");
  expect(fetchFn).toHaveBeenCalledTimes(3);
  const [url, init] = fetchFn.mock.calls[0]!;
  expect(url).toBe("http://workers.test/run/media-transcription");
  expect(JSON.parse(String(init.body))).toEqual(input);
});

it("gives up after short retries", async () => {
  const fetchFn = stubFetch([() => new Response("down", { status: 503 })]);

  expect(await trigger()).toContain("status 503");
  expect(fetchFn).toHaveBeenCalledTimes(4);
});

it("does not repeat a refused call", async () => {
  const fetchFn = stubFetch([() => new Response("no", { status: 401 })]);

  expect(await trigger()).toContain("status 401");
  expect(fetchFn).toHaveBeenCalledTimes(1);
});
