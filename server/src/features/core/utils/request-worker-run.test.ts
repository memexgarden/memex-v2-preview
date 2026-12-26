import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Effect } from "effect";
import { requestWorkerRun } from "./request-worker-run";

let answers: Array<number | Error>;
let requests: Array<{ url: string; init: RequestInit }>;

beforeEach(() => {
  vi.useFakeTimers();
  requests = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const answer = answers[requests.length];
    requests.push({ url, init });
    if (answer instanceof Error) throw answer;
    return new Response("body", { status: answer });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function send(serviceUrl = "http://workers.test/") {
  const exit = Effect.runPromise(
    Effect.flip(
      requestWorkerRun({
        serviceUrl,
        authToken: "token",
        runnerName: "save-content-bulk-import",
        payload: { parentRequestId: "import-1" },
      }),
    ).pipe(Effect.catch(() => Effect.succeed(null))),
  );
  await vi.runAllTimersAsync();
  return exit;
}

describe("requestWorkerRun", () => {
  it("names the item, again after a short outage", async () => {
    answers = [new Error("refused"), 503, 202];
    expect(await send()).toBeNull();
    expect(requests).toHaveLength(3);
    expect(requests[2]!.url).toBe(
      "http://workers.test/run/save-content-bulk-import",
    );
    expect(requests[2]!.init).toMatchObject({
      headers: { Authorization: "Bearer token" },
      body: '{"parentRequestId":"import-1"}',
    });
  });

  it("fails after the last try, and at once when a retry cannot help", async () => {
    answers = [503, 503, 503, 503];
    expect(await send()).toMatchObject({ transient: true });
    expect(requests).toHaveLength(4);

    requests = [];
    answers = [401];
    expect(await send()).toMatchObject({ transient: false });
    expect(requests).toHaveLength(1);

    requests = [];
    expect(await send(" ")).toMatchObject({ transient: false });
    expect(requests).toHaveLength(0);
  });
});
