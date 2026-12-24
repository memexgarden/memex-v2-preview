import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatIndexingService } from "./chat-indexing-service";

const chat = { userId: "user-1", threadId: "thread-1" };

function setUp(answers: Array<number | Error>) {
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const service = new ChatIndexingService({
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

describe("ChatIndexingService", () => {
  it("asks the functions server to index the chat for its owner", async () => {
    const { requests, service } = setUp([200]);
    service.start(chat);
    await service.settled();
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe(
      "http://127.0.0.1:9/api/v1/functions/index-chat-thread",
    );
    expect(requests[0].init.headers).toMatchObject({
      "x-provider-runtime-token": "service-token",
      "x-memex-user-id": "user-1",
    });
    expect(requests[0].init.body).toBe('{"threadId":"thread-1"}');
  });

  it("tries again after a short failure", async () => {
    const { requests, service } = setUp([new Error("Connection reset"), 200]);
    service.start(chat);
    await service.settled();
    expect(requests).toHaveLength(2);
  });

  it("logs the failure after the last try", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { requests, service } = setUp([503, 503, 503]);
    service.start(chat);
    await service.settled();
    expect(requests).toHaveLength(3);
    expect(log).toHaveBeenCalledWith("Chat indexing request failed", {
      threadId: "thread-1",
      error: "Chat indexing returned HTTP 503",
    });
  });
});
