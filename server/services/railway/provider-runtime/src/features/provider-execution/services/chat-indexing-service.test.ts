import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatIndexingService } from "./chat-indexing-service";

const chat = { userId: "user-1", threadId: "thread-1" };

function setUp(
  answers: Array<number | Error | Promise<Response>>,
  retryDelayMs = 1,
) {
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const service = new ChatIndexingService({
    fetch: (async (url: string, init: RequestInit) => {
      const answer = answers[requests.length];
      requests.push({ url, init });
      if (answer instanceof Error) throw answer;
      if (answer instanceof Promise) return answer;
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

describe("ChatIndexingService", () => {
  it("asks the functions server to index the chat for its owner", async () => {
    const { requests, service } = setUp([200]);
    service.start(chat);
    await Effect.runPromise(service.settled());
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
    await vi.waitFor(() => expect(requests).toHaveLength(2));
    await Effect.runPromise(service.settled());
    expect(requests).toHaveLength(2);
  });

  it("logs the failure after the last try", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { requests, service } = setUp([503, 503, 503]);
    service.start(chat);
    await vi.waitFor(() => expect(log).toHaveBeenCalled());
    expect(requests).toHaveLength(3);
    expect(log).toHaveBeenCalledWith("Chat indexing request failed", {
      threadId: "thread-1",
      error: "Chat indexing returned HTTP 503",
    });
  });

  it("ends the wait for another try when the runtime stops", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { requests, service } = setUp([503, 200], 60_000);
    service.start(chat);
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    await Effect.runPromise(service.settled());
    expect(requests).toHaveLength(1);
    expect(log).toHaveBeenCalledWith("Chat indexing request failed", {
      threadId: "thread-1",
      error: "Chat indexing returned HTTP 503",
    });
  });

  it("lets a sent request finish when the runtime stops", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const answer = Promise.withResolvers<Response>();
    const { requests, service } = setUp([answer.promise]);
    service.start(chat);
    let isSettled = false;
    const settled = Effect.runPromise(service.settled()).then(() => {
      isSettled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(isSettled).toBe(false);
    expect(requests[0].init.signal?.aborted).toBe(false);
    answer.resolve(new Response("{}"));
    await settled;
    expect(log).not.toHaveBeenCalled();
  });

  it("does not repeat an accepted request whose answer breaks", async () => {
    const broken = new Response(
      new ReadableStream({
        cancel: () => Promise.reject(new Error("Connection reset")),
      }),
    );
    const { requests, service } = setUp([Promise.resolve(broken), 200]);
    service.start(chat);
    await new Promise((resolve) => setTimeout(resolve, 50));
    await Effect.runPromise(service.settled());
    expect(requests).toHaveLength(1);
  });
});
