import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  collect,
  createSearchBackgroundHarness,
  fromEvents,
  resultsEvent,
} from "@/features/search/logic/test-search-background-module";
import type { SearchBackgroundRemoteInterface } from "@/features/search/logic/types";
import { createRpcClient, createRpcServer } from "../web-extension-rpc";
import { DirectRpcTransport } from "./direct";

describe("direct search RPC with a caller signal and no default signal", () => {
  it.each(["return", "destroy"] as const)(
    "aborts a blocked search on %s and leaves the caller active",
    async (stop) => {
      const started = Promise.withResolvers<AbortSignal>();
      const release = Promise.withResolvers<void>();
      const { logic } = await createSearchBackgroundHarness({
        async *stream(signal) {
          started.resolve(signal);
          signal.addEventListener("abort", () => release.resolve(), {
            once: true,
          });
          await release.promise;
          signal.throwIfAborted();
          yield resultsEvent();
        },
      });
      const transport = new DirectRpcTransport();
      onTestFinished(createRpcServer(transport, { search: logic }));
      const client = createRpcClient<{
        search: SearchBackgroundRemoteInterface;
      }>(transport);
      const caller = new AbortController();
      const add = vi.spyOn(caller.signal, "addEventListener");
      const remove = vi.spyOn(caller.signal, "removeEventListener");
      const stream = client
        .search({ signal: caller.signal })
        .streamSearchContent({ query: "apple" });
      const next = stream.next();
      const producer = await started.promise;
      expect(producer.aborted).toBe(false);
      try {
        if (stop === "return") {
          await stream.return?.();
          await expect(next).resolves.toMatchObject({ done: true });
        } else {
          transport.destroy();
          await expect(next).rejects.toMatchObject({ name: "AbortError" });
        }
        expect(producer.aborted).toBe(true);
        expect(caller.signal.aborted).toBe(false);
        expect(remove.mock.calls.length).toBe(add.mock.calls.length);
      } finally {
        release.resolve();
        caller.abort();
      }
    },
  );

  it("stops a search on break without cancelling another search by the same caller", async () => {
    const { client, streamCalls } = await createSearchBackgroundHarness({
      stream: fromEvents([resultsEvent()]),
    });
    const caller = new AbortController();
    const search = client.search({ signal: caller.signal });
    const other = search.streamSearchContent({ query: "apple" });
    await other.next();
    for await (const event of search.streamSearchContent({ query: "apple" })) {
      expect(event.type).toBe("results");
      break;
    }
    expect(streamCalls[1].options.signal.aborted).toBe(true);
    expect(streamCalls[0].options.signal.aborted).toBe(false);
    expect(caller.signal.aborted).toBe(false);
    await collect(other);
    expect(streamCalls[0].options.signal.aborted).toBe(false);
    caller.abort();
    expect(streamCalls[0].options.signal.aborted).toBe(true);
  });
});
