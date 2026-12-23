import { describe, expect, it, vi } from "vitest";
import { setUpCloudFunctionsService } from "./test-fixtures/cloud-functions-service-setup";

describe.each(["streamCall", "streamJsonCall"] as const)(
  "%s lifetime",
  (method) => {
    async function open(first?: string) {
      const caller = new AbortController();
      const cancel = vi.fn(() => new Promise<void>(() => {}));
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          if (first) controller.enqueue(new TextEncoder().encode(first));
        },
        cancel,
      });
      const { service, reports } = setUpCloudFunctionsService({
        replies: [() => new Response(body)],
      });
      const { stream } = await service[method](
        "chat",
        {},
        { signal: caller.signal },
      );
      return {
        iterator: stream[Symbol.asyncIterator](),
        caller,
        body,
        cancel,
        reports,
      };
    }

    it("cancels the response once before the first read", async () => {
      const { iterator, body, caller, cancel } = await open();
      await iterator.return!();
      caller.abort();
      expect(body.locked).toBe(false);
      expect(cancel).toHaveBeenCalledTimes(1);
    });

    it("reports a rejected cancel hook and releases the lock", async () => {
      const { iterator, body, cancel, reports } =
        await open('{"content":"a"}\n');
      const failure = new Error("cancel failed");
      cancel.mockRejectedValueOnce(failure);
      await iterator.next();
      await iterator.return!();
      expect(body.locked).toBe(false);
      await vi.waitFor(() =>
        expect(reports.map(({ error }) => error)).toEqual([failure]),
      );
    });

    it("detaches the abort listener on a terminal event", async () => {
      const { iterator, caller, body, cancel } = await open('{"done":true}\n');
      const remove = vi.spyOn(caller.signal, "removeEventListener");
      await expect(iterator.next()).resolves.toMatchObject({ done: true });
      expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
      expect(body.locked).toBe(false);
      caller.abort();
      expect(cancel).toHaveBeenCalledTimes(1);
    });

    it("releases a pending read without waiting for driver cancellation", async () => {
      const { iterator, body, cancel } = await open();
      const pending = iterator.next();
      await vi.waitFor(() => expect(body.locked).toBe(true));
      const closing = iterator.return!();
      await vi.waitFor(() => expect(body.locked).toBe(false));
      await expect(pending).resolves.toMatchObject({ done: true });
      await closing;
      await iterator.return!();
      expect(cancel).toHaveBeenCalledTimes(1);
    });

    it("discards buffered events when the caller stops between reads", async () => {
      const { iterator, body, caller, cancel } = await open(
        '{"content":"a"}\n{"content":"b"}\n',
      );
      expect((await iterator.next()).done).toBe(false);
      caller.abort();
      await vi.waitFor(() => expect(body.locked).toBe(false));
      await expect(iterator.next()).rejects.toBe(caller.signal.reason);
      expect(cancel).toHaveBeenCalledTimes(1);
    });
  },
);
