import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BootPrefetchService } from "./boot-prefetch-service";

const url = "https://en.wikipedia.org/wiki/Hypertext";

function setup() {
  const pending = Promise.withResolvers<Response>();
  const fetch = vi.fn<typeof globalThis.fetch>(() => pending.promise);
  const service = new BootPrefetchService({
    fetch,
    logger: new MemoryLoggerService(),
  });
  const report = vi.fn();
  service.connectFailureReporter(report);
  service.prefetch({ slot: "search", url, init: {} });
  service.close();
  return { service, fetch, report, pending };
}

describe("boot prefetch ownership", () => {
  afterEach(() => vi.useRealTimers());

  it("releases one viewer and gives concurrent readers separate bodies", async () => {
    const { service, fetch, pending, report } = setup();
    const viewer = new AbortController();
    const leaving = service.fetch(url, { signal: viewer.signal });
    const second = service.fetch(url);
    const third = service.fetch(url);
    viewer.abort();
    expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(false);
    await expect(leaving).rejects.toBe(viewer.signal.reason);
    const body = new URL(url).pathname;
    pending.resolve(new Response(body));
    const responses = await Promise.all([second, third]);
    expect(
      await Promise.all(responses.map((response) => response.text())),
    ).toEqual([body, body]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(report).not.toHaveBeenCalled();
    await service.fetch(url);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("evicts an unclaimed rejection and reports it once before the next read", async () => {
    vi.useFakeTimers();
    const { service, pending, fetch, report } = setup();
    const failure = new TypeError();
    pending.reject(failure);
    await vi.advanceTimersByTimeAsync(0);
    expect(report).toHaveBeenCalledExactlyOnceWith(failure, "search");
    const response = new Response();
    fetch.mockResolvedValueOnce(response);
    await expect(service.fetch(url)).resolves.toBe(response);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(report).toHaveBeenCalledTimes(1);
  });

  it("keeps ownership through expiry when an adopter leaves and fetch ignores abort", async () => {
    vi.useFakeTimers();
    const { service, fetch, report } = setup();
    const viewer = new AbortController();
    const wait = service.fetch(new Request(url, { signal: viewer.signal }));
    viewer.abort();
    const result = wait.catch((error) => error);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(report).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(await result).toBe(viewer.signal.reason);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps different authorization headers separate and delivers an adopted failure once", async () => {
    const { service, pending, fetch, report } = setup();
    const response = new Response();
    fetch.mockResolvedValueOnce(response);
    await expect(
      service.fetch(url, { headers: { authorization: crypto.randomUUID() } }),
    ).resolves.toBe(response);
    const wait = service.fetch(url);
    const failure = new TypeError();
    pending.reject(failure);
    await expect(wait).rejects.toBe(failure);
    expect(report).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
