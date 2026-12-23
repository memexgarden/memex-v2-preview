import { afterEach, describe, expect, it, vi } from "vitest";
import { AutoTaggingRetryService } from "./auto-tagging-retry-service";

const connection = { id: "connection-1", userId: "user-1" };

function setUp(answers: Array<number | Error>) {
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const service = new AutoTaggingRetryService({
    fetch: (async (url: string, init: RequestInit) => {
      const answer = answers[requests.length];
      requests.push({ url, init });
      if (answer instanceof Error) throw answer;
      return new Response("{}", { status: answer });
    }) as typeof fetch,
    apiUrl: "http://127.0.0.1:9",
    internalServiceToken: "service-token",
    retryDelayMs: 1,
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
    await service.settled();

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
    await service.settled();

    expect(requests).toHaveLength(3);
    expect(log).toHaveBeenCalledWith(
      "Auto-tagging retry after a connection failed",
      {
        connectionId: "connection-1",
        error: "Auto-tagging retry returned HTTP 503",
      },
    );
  });
});
