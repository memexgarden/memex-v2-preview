import { describe, expect, it } from "vitest";
import { MemexApiError, MemexClient } from "./index.js";

const COMMAND_METHODS = [
  "saveContentByUrl",
  "saveContentEntity",
  "addNoteToContent",
  "agentCreateUser",
] as const;

type CommandMethod = (typeof COMMAND_METHODS)[number];

function callCommand(params: {
  client: MemexClient;
  method: CommandMethod;
  options: { signal: AbortSignal };
}): Promise<unknown> {
  const { client, method, options } = params;
  switch (method) {
    case "saveContentByUrl":
      return client.saveContentByUrl({ url: import.meta.url }, options);
    case "saveContentEntity":
      return client.saveContentEntity({ data: {} }, options);
    case "addNoteToContent":
      return client.addNoteToContent({ note: "" }, options);
    case "agentCreateUser":
      return client.agentCreateUser(
        { targetUserEmail: "" },
        { ...options, agentServiceToken: "" },
      );
  }
}

describe("MemexClient request lifetime", () => {
  it("rejects already cancelled reads before the transport starts", async () => {
    let dispatched = false;
    const client = new MemexClient({
      fetch: async () => {
        dispatched = true;
        return new Response();
      },
    });
    const signal = AbortSignal.abort();
    await expect(client.search({}, { signal })).rejects.toBe(signal.reason);
    expect(dispatched).toBe(false);
  });

  it.each(COMMAND_METHODS)(
    "completes %s even with an already aborted signal",
    async (method) => {
      let transportSignal: AbortSignal | null | undefined;
      let dispatched = false;
      const client = new MemexClient({
        fetch: async (_, init) => {
          dispatched = true;
          transportSignal = init?.signal;
          return Response.json({});
        },
      });
      const result = await callCommand({
        client,
        method,
        options: { signal: AbortSignal.abort() },
      });
      expect(dispatched).toBe(true);
      expect(transportSignal).toBeUndefined();
      expect(result).toEqual({});
    },
  );

  it("cancels one search while another on the same client stays active", async () => {
    const signals: (AbortSignal | null | undefined)[] = [];
    const client = new MemexClient({
      fetch: (_, init) => {
        signals.push(init?.signal);
        // A host can ignore cancellation and leave the fetch pending.
        return new Promise(() => {});
      },
    });
    const first = new AbortController();
    const second = new AbortController();
    const pending = client.searchContent({}, { signal: first.signal });
    const other = client.search({}, { signal: second.signal });
    first.abort();
    await expect(pending).rejects.toBe(first.signal.reason);
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);
    second.abort();
    await expect(other).rejects.toBe(second.signal.reason);
  });

  it.each([200, 403])(
    "interrupts a pending response body at HTTP %i",
    async (status) => {
      const owner = new AbortController();
      let transport: AbortSignal | null | undefined;
      const client = new MemexClient({
        fetch: async (_, init) => {
          transport = init?.signal;
          const body = new ReadableStream(
            {
              // Leave the body pending even after the caller stops waiting.
              pull() {
                owner.abort();
              },
            },
            { highWaterMark: 0 },
          );
          return new Response(body, { status });
        },
      });
      const result = client.getAvailableTagNames({ signal: owner.signal });
      const failure = await result.catch((error: unknown) => error);
      expect(failure).toBe(owner.signal.reason);
      expect(transport?.aborted).toBe(true);
    },
  );

  it.each(COMMAND_METHODS)(
    "preserves the failure of %s after dispatch",
    async (method) => {
      const owner = new AbortController();
      const failure = new TypeError();
      const client = new MemexClient({
        fetch: async (_, init) => {
          owner.abort();
          init?.signal?.throwIfAborted();
          throw failure;
        },
      });
      await expect(
        callCommand({ client, method, options: { signal: owner.signal } }),
      ).rejects.toBe(failure);
    },
  );

  it("preserves the API error when an error response has no JSON body", async () => {
    const response = new Response(null, {
      status: 401,
      headers: { "content-type": "application/json" },
    });
    const client = new MemexClient({ fetch: async () => response });
    const failure = await client
      .getAvailablePlans()
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(MemexApiError);
    expect(failure).toMatchObject({
      status: response.status,
      message: String(response.status),
    });
  });
});
