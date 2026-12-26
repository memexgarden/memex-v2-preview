import { describe, expect, it } from "vitest";
import {
  collect,
  HOSTED_URL,
  json,
  LOCAL_URL,
  setUpCloudFunctionsService,
  streamOf,
  type Reply,
} from "./test-fixtures/cloud-functions-service-setup";

const lines = (...items: unknown[]) =>
  items.map((item) => `${JSON.stringify(item)}\n`).join("");

function setUpStream(reply: Reply, url = HOSTED_URL) {
  return setUpCloudFunctionsService({ url, replies: [reply] });
}

async function readText(reply: Reply, url?: string) {
  const { service } = setUpStream(reply, url);
  const { stream } = await service.streamCall("chat" as never, {} as never);
  return collect(stream);
}

async function readEvents(reply: Reply, url?: string) {
  const { service } = setUpStream(reply, url);
  const { stream } = await service.streamJsonCall(
    "stream-search" as never,
    {} as never,
  );
  return collect(stream);
}

describe("CloudFunctionsService.streamCall", () => {
  it("joins lines and characters that arrive in more than one chunk", async () => {
    const encoded = new TextEncoder().encode(
      `${lines({ content: "caf\u00e9" })}\n${lines({ other: 1 })}{"content":"end"}`,
    );
    const split = encoded.indexOf(0xc3) + 1;
    const parts = [encoded.slice(0, split), encoded.slice(split)];
    const reply: Reply = () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            const part = parts.shift();
            if (part) controller.enqueue(part);
            else controller.close();
          },
        }),
      );
    expect(await readText(reply)).toEqual(["caf\u00e9", "end"]);
  });

  it("stops at the done line", async () => {
    expect(
      await readText(
        streamOf([lines({ content: "a" }, { done: true }, { content: "b" })]),
      ),
    ).toEqual(["a"]);
  });

  it("rejects on an error line and on a line that is not JSON", async () => {
    await expect(
      readText(streamOf([lines({ error: "no model" })])),
    ).rejects.toThrow("no model");
    await expect(readText(streamOf(['{"error":"at end"}']))).rejects.toThrow(
      "at end",
    );
    await expect(readText(streamOf(["not json\n"]))).rejects.toThrow(
      SyntaxError,
    );
  });

  it("refreshes a session token that the message names as invalid", async () => {
    const { service, authorizations } = setUpCloudFunctionsService({
      signedIn: true,
      replies: [
        () => json({ message: "Invalid JWT" }, 403),
        streamOf([lines({ content: "a" })]),
      ],
    });
    const { stream } = await service.streamCall("chat" as never, {} as never);
    expect(await collect(stream)).toEqual(["a"]);
    expect(authorizations()).toEqual(["Bearer old-token", "Bearer new-token"]);
  });

  it("reports a rejected stream with the code of the server", async () => {
    const { service, reports } = setUpStream(() =>
      json(
        { message: "No credits", errorCode: "EMPTY", provider: "codex" },
        402,
      ),
    );
    const error: unknown = await service
      .streamCall("chat" as never, {} as never)
      .catch((reason: unknown) => reason);
    expect(error).toMatchObject({
      message: "Memex could not complete the request (402): No credits",
      errorCode: "EMPTY",
      provider: "codex",
    });
    expect(reports).toEqual([
      { error, context: "[CloudFunctionsService] streamCall failed: chat" },
    ]);
  });

  it("explains and reports a connection failure", async () => {
    const { service, reports } = setUpStream(() => {
      throw new TypeError("Failed to fetch");
    });
    await expect(
      service.streamCall("chat" as never, {} as never),
    ).rejects.toThrow("Could not reach Memex");
    expect(reports).toHaveLength(1);
  });

  it("does not report a stream that its caller stopped", async () => {
    const caller = new AbortController();
    const { service, reports } = setUpStream((request) => {
      caller.abort();
      throw request.signal.reason;
    });
    await expect(
      service.streamCall("chat" as never, {} as never, {
        signal: caller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(reports).toEqual([]);
  });
});

describe("CloudFunctionsService.streamJsonCall", () => {
  const complete = { type: "complete" };
  const typedError = { type: "error", error: "one source failed" };

  it("gives each event, also a typed error event and the last line", async () => {
    expect(
      await readEvents(
        streamOf([lines(typedError), lines(complete).trimEnd()]),
      ),
    ).toEqual([typedError, complete]);
    expect(
      await readEvents(streamOf([lines({ done: true }, complete)])),
    ).toEqual([]);
  });

  it("rejects on an error line without a type", async () => {
    await expect(
      readEvents(streamOf([lines({ error: "search failed" })])),
    ).rejects.toThrow("search failed");
  });

  it("ignores a broken local connection only after the complete event", async () => {
    const failure = new Error("error reading a body from connection");
    const failureLine = JSON.stringify({ error: failure.message });
    const completeLine = lines(complete);

    expect(
      await readEvents(streamOf([completeLine], failure), LOCAL_URL),
    ).toEqual([complete]);
    expect(
      await readEvents(streamOf([completeLine, `${failureLine}\n`]), LOCAL_URL),
    ).toEqual([complete]);
    expect(
      await readEvents(streamOf([completeLine, failureLine]), LOCAL_URL),
    ).toEqual([complete]);

    await expect(readEvents(streamOf([], failure), LOCAL_URL)).rejects.toThrow(
      failure.message,
    );
    await expect(
      readEvents(streamOf([completeLine], failure), HOSTED_URL),
    ).rejects.toThrow(failure.message);
  });
});
