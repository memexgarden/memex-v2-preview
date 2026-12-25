import { afterEach, describe, expect, it, vi } from "vitest";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { AutoTaggingRetryService } from "./auto-tagging-retry-service";

const connection = { id: "connection-1", userId: "user-1" };

function setUp(
  answers: Array<number | Error | Promise<Response>>,
  { retryDelayMs = 1 } = {},
) {
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const service = new AutoTaggingRetryService({
    fetch: (async (url: string, init: RequestInit) => {
      const answer = answers[requests.length];
      requests.push({ url, init });
      if (answer instanceof Error) throw answer;
      if (typeof answer !== "number") return answer;
      return new Response("{}", { status: answer });
    }) as typeof fetch,
    apiUrl: "http://127.0.0.1:9",
    internalServiceToken: "service-token",
    retryDelayMs,
  });
  return { requests, service };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AutoTaggingRetryService", () => {
  it("asks for the retry of the connected user, again after a short failure", async () => {
    const { requests, service } = setUp([new Error("Connection reset"), 200]);

    service.start(connection);
    expect(service.hasActiveWork()).toBe(true);
    await runRuntimeEffect(service.settled());

    expect(service.hasActiveWork()).toBe(false);
    expect(requests).toHaveLength(2);
    expect(requests[1].url).toBe(
      "http://127.0.0.1:9/api/v1/functions/retry-connection-failed-auto-tagging",
    );
    expect(requests[1].init.headers).toMatchObject({
      "x-provider-runtime-token": "service-token",
      "x-memex-user-id": "user-1",
    });
  });

  it("logs the failure after the last try and does not throw", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { requests, service } = setUp([503, 503, 503]);

    service.start(connection);
    await runRuntimeEffect(service.settled());

    expect(requests).toHaveLength(3);
    expect(log).toHaveBeenCalledWith(
      "Auto-tagging retry after a connection failed",
      {
        connectionId: "connection-1",
        error: "Auto-tagging retry returned HTTP 503",
      },
    );
  });

  it("ends the wait for another try when the runtime stops", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { requests, service } = setUp([503], { retryDelayMs: 60 * 60_000 });

    service.start(connection);
    await expect.poll(() => requests.length).toBe(1);
    service.stop();
    await runRuntimeEffect(service.settled());

    expect(requests).toHaveLength(1);
    expect(log).toHaveBeenCalledWith(
      "Auto-tagging retry after a connection failed",
      {
        connectionId: "connection-1",
        error: "Auto-tagging retry returned HTTP 503",
      },
    );
  });

  it("lets a sent request finish when the runtime stops", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const answer = Promise.withResolvers<Response>();
    const { requests, service } = setUp([answer.promise]);

    service.start(connection);
    service.stop();
    let settled = false;
    const end = runRuntimeEffect(service.settled()).then(() => {
      settled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settled).toBe(false);
    expect(requests[0].init.signal?.aborted).toBe(false);
    answer.resolve(new Response("{}"));
    await end;

    expect(requests).toHaveLength(1);
    expect(log).not.toHaveBeenCalled();
  });

  it("does not repeat an accepted request whose answer breaks", async () => {
    const broken = new Response(
      new ReadableStream({
        cancel: () => Promise.reject(new Error("Connection reset")),
      }),
    );
    const { requests, service } = setUp([Promise.resolve(broken), 200]);

    service.start(connection);
    await runRuntimeEffect(service.settled());

    expect(requests).toHaveLength(1);
  });
});
