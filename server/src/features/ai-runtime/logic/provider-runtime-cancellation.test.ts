import { once } from "node:events";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { json } from "node:stream/consumers";
import { inspect } from "node:util";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type {
  AiExecutionEvent,
  AiExecutionStartRequest,
} from "@app/common/features/ai-runtime/services/types";
import { ProviderRuntimeService } from "@app/common/features/ai-runtime/services/provider-runtime-service";

const START_LIMIT_MS = 120_000;
const CANCEL_LIMIT_MS = 30_000;

type Answer = (
  response: ServerResponse,
  request: IncomingMessage,
) => void | Promise<void>;

const accept: Answer = (response) => {
  response
    .writeHead(202)
    .end(JSON.stringify({ execution: { id: "execution-1" } }));
};
const event = (payload: object) =>
  `${JSON.stringify({
    version: 1,
    id: crypto.randomUUID(),
    executionId: "execution-1",
    sequence: 1,
    occurredAt: new Date().toISOString(),
    provider: "codex",
    ...payload,
  })}\n`;
const running = event({ type: "status", status: "running" });
const failed = event({
  type: "error",
  error: { code: "internal_error", message: "Failed", retryable: false },
});
/** Sends one event and keeps the stream open. */
const keepRunning: Answer = (response) => {
  response.writeHead(200).write(running);
};

/** A local HTTP server in place of the runtime, behind the real client. */
async function startRuntime(
  answers: { start?: Answer; stream?: Answer; cancel?: Answer } = {},
  { hasReceiver = true } = {},
) {
  const calls: string[] = [];
  const reports: { error: unknown; executionId: string }[] = [];
  const server = createServer((request, response) => {
    void (async () => {
      const [, , id, command] = request.url!.split("/");
      if (!id) {
        const body = (await json(request)) as AiExecutionStartRequest;
        calls.push(`start ${body.executionId}`);
        await (answers.start ?? accept)(response, request);
        return;
      }
      calls.push(`${command} ${id}`);
      if (command === "stream") {
        await (answers.stream ?? keepRunning)(response, request);
      } else {
        const cancel = answers.cancel ?? ((r) => void r.writeHead(202).end());
        await cancel(response, request);
      }
    })();
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  const service = new ProviderRuntimeService({
    serviceUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    internalToken: "runtime-token",
    ...(hasReceiver
      ? {
          reportCancelFailure: (error, { executionId }) =>
            void reports.push({ error, executionId }),
        }
      : {}),
  });
  const execute = (options: {
    signal?: AbortSignal;
    taskKind?: AiExecutionStartRequest["taskKind"];
  }) =>
    service.executeTaskForUser({
      userId: "user-1",
      signal: options.signal,
      request: {
        version: 1,
        sourceEffectsProtocolVersion: 1,
        executionId: "execution-1",
        userId: "user-1",
        taskKind: options.taskKind ?? "chat",
        input: { type: "text", text: "Rank these pages" },
        instructionProfile: { id: "rank", version: "1", instructions: "Rank" },
        sourcePackets: [],
        workspace: { files: [] },
        toolPolicy: { approval: "never" },
        mcpPolicy: { memexGatewayEnabled: false, servers: [] },
        resultContract: { type: "text" },
      },
    });
  return {
    execute,
    calls,
    reports,
    called: (call: string) => expect.poll(() => calls).toContain(call),
    /** Leaves time for a second command, which must not come. */
    expectCalls: async (expected: string[]) => {
      await expect.poll(() => calls).toEqual(expected);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(calls).toEqual(expected);
    },
  };
}

/** Ends the time limits of one length when the test says so. */
function controlLimit(durationMs: number) {
  const limit = new AbortController();
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) =>
    ms === durationMs ? limit.signal : timeout(ms),
  );
  return () =>
    limit.abort(new DOMException("The limit has ended", "TimeoutError"));
}

/** Fails instead of waiting for a promise that something holds. */
const soon = <Result>(promise: Promise<Result>) =>
  Promise.race([
    promise,
    new Promise<never>((_resolve, reject) =>
      setTimeout(() => reject(new Error("The caller is held")), 2_000),
    ),
  ]);

const iterate = (stream: AsyncIterable<AiExecutionEvent>) =>
  stream[Symbol.asyncIterator]();

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a caller that leaves during the start", () => {
  it("cancels the accepted run once when its answer arrives", async () => {
    const answer = Promise.withResolvers<void>();
    const runtime = await startRuntime({
      start: async (response, request) => {
        await answer.promise;
        await accept(response, request);
      },
    });
    const caller = new AbortController();
    const result = runtime.execute({ signal: caller.signal });
    await runtime.called("start execution-1");

    const reason = new Error("The user stopped the task");
    caller.abort(reason);
    await expect(soon(result)).rejects.toBe(reason);
    expect(runtime.calls).toEqual(["start execution-1"]);
    answer.resolve();

    await runtime.expectCalls(["start execution-1", "cancel execution-1"]);
    expect(runtime.reports).toEqual([]);
  });

  it("cancels the accepted summary once after the time limit", async () => {
    const endLimit = controlLimit(START_LIMIT_MS);
    const answer = Promise.withResolvers<void>();
    const runtime = await startRuntime({
      start: async (response, request) => {
        await answer.promise;
        await accept(response, request);
      },
    });
    const result = runtime.execute({ taskKind: "content_summary" });
    await runtime.called("start execution-1");

    // The wait for the abandoned start gets its own limit.
    vi.mocked(AbortSignal.timeout).mockReturnValue(
      new AbortController().signal,
    );
    endLimit();
    await expect(soon(result)).rejects.toMatchObject({ name: "TimeoutError" });
    answer.resolve();
    await runtime.expectCalls(["start execution-1", "cancel execution-1"]);
  });

  it("cancels by the known ID when the start never gets an answer", async () => {
    const endLimit = controlLimit(START_LIMIT_MS);
    const runtime = await startRuntime({ start: () => undefined });
    const caller = new AbortController();
    const result = runtime.execute({ signal: caller.signal });
    await runtime.called("start execution-1");
    caller.abort();
    await expect(soon(result)).rejects.toMatchObject({ name: "AbortError" });
    endLimit();
    await runtime.expectCalls(["start execution-1", "cancel execution-1"]);
  });

  it("cancels nothing when the runtime refuses the start", async () => {
    const answer = Promise.withResolvers<void>();
    const runtime = await startRuntime({
      start: async (response) => {
        await answer.promise;
        response.writeHead(400).end('{"error":"No connection"}');
      },
    });
    const caller = new AbortController();
    const result = runtime.execute({ signal: caller.signal });
    await runtime.called("start execution-1");
    caller.abort();
    await expect(soon(result)).rejects.toThrow();
    answer.resolve();
    await runtime.expectCalls(["start execution-1"]);
  });

  it("ends the wait for a free place without another start", async () => {
    const warn = vi.spyOn(console, "warn").mockReturnValue(undefined);
    const runtime = await startRuntime({
      start: (response) => {
        response
          .writeHead(429, { "Retry-After": "5" })
          .end('{"code":"execution_capacity_full"}');
      },
    });
    const caller = new AbortController();
    const result = runtime.execute({
      signal: caller.signal,
      taskKind: "content_summary",
    });
    await expect.poll(() => warn).toHaveBeenCalled();
    caller.abort();
    await expect(soon(result)).rejects.toMatchObject({ name: "AbortError" });
    await runtime.expectCalls(["start execution-1"]);
  });
});

it("starts a summary again when the runtime has a free place", async () => {
  vi.spyOn(console, "warn").mockReturnValue(undefined);
  vi.spyOn(Math, "random").mockReturnValue(0);
  let starts = 0;
  const runtime = await startRuntime({
    start: (response, request) => {
      starts += 1;
      if (starts > 1) return accept(response, request);
      response
        .writeHead(429, { "Retry-After": "0.05" })
        .end('{"code":"execution_capacity_full"}');
    },
    stream: (response) => {
      response.writeHead(200).end(running + failed);
    },
  });
  const events: string[] = [];
  for await (const { type } of await runtime.execute({
    taskKind: "content_summary",
  }))
    events.push(type);
  expect(events).toEqual(["status", "error"]);
  await runtime.expectCalls([
    "start execution-1",
    "start execution-1",
    "stream execution-1",
  ]);
});

it("cancels by the known ID when the connection of a start breaks", async () => {
  const runtime = await startRuntime({
    start: (response) => {
      response.destroy();
    },
  });
  await expect(soon(runtime.execute({}))).rejects.toThrow("fetch failed");
  await runtime.expectCalls(["start execution-1", "cancel execution-1"]);
});

it.each([502, 503, 504])(
  "cancels by the known ID when a proxy answers a start with %i",
  async (status) => {
    const runtime = await startRuntime({
      start: (response) => {
        response.writeHead(status).end('{"error":"Upstream failed"}');
      },
    });
    await expect(soon(runtime.execute({}))).rejects.toThrow(
      `Provider runtime returned ${status}: {"error":"Upstream failed"}`,
    );
    await runtime.expectCalls(["start execution-1", "cancel execution-1"]);
  },
);

it("cancels nothing when the runtime itself answers a start with 503", async () => {
  const runtime = await startRuntime({
    start: (response) => {
      response
        .writeHead(503, { "x-memex-provider-runtime": "1" })
        .end('{"error":"Provider runtime is shutting down"}');
    },
  });
  await expect(soon(runtime.execute({}))).rejects.toThrow("shutting down");
  await runtime.expectCalls(["start execution-1"]);
});

describe("a caller that leaves the events", () => {
  it("does not wait for a cancel command without an answer", async () => {
    const endLimit = controlLimit(CANCEL_LIMIT_MS);
    const closed = Promise.withResolvers<void>();
    const runtime = await startRuntime({
      cancel: (response) => {
        response.once("close", () => closed.resolve());
      },
    });
    const events = iterate(await runtime.execute({}));
    await events.next();
    await soon(events.return!());
    await runtime.called("cancel execution-1");
    expect(runtime.reports).toEqual([]);

    endLimit();
    await soon(closed.promise);
    await expect.poll(() => runtime.reports).toHaveLength(1);
    expect(runtime.reports[0]).toMatchObject({
      executionId: "execution-1",
      error: { details: { errorName: "TimeoutError" } },
    });
  });

  it("reports a refused cancel command once", async () => {
    const runtime = await startRuntime({
      cancel: (response) => {
        response.writeHead(500).end("The invented page text");
      },
    });
    const caller = new AbortController();
    const events = iterate(await runtime.execute({ signal: caller.signal }));
    await events.next();
    const pending = events.next();
    caller.abort();
    await expect(soon(pending)).rejects.toMatchObject({ name: "AbortError" });
    await events.return!();

    await runtime.expectCalls([
      "start execution-1",
      "stream execution-1",
      "cancel execution-1",
    ]);
    expect(runtime.reports).toMatchObject([
      {
        executionId: "execution-1",
        error: {
          message: "Provider runtime cancel failed (Error, 500)",
          details: { errorName: "Error", status: 500 },
        },
      },
    ]);
    // A receiver logs the error with its stack and its cause.
    expect(inspect(runtime.reports, { depth: null })).not.toContain(
      "invented page text",
    );
  });

  it("logs a failed cancel command without the text of the answer", async () => {
    const log = vi.spyOn(console, "error").mockReturnValue(undefined);
    const runtime = await startRuntime(
      {
        cancel: (response) => {
          response.writeHead(500).end('{"error":"The invented page text"}');
        },
      },
      { hasReceiver: false },
    );
    const events = iterate(await runtime.execute({}));
    await events.next();
    await events.return!();

    await expect.poll(() => log.mock.calls).toHaveLength(1);
    expect(log.mock.calls).toEqual([
      [
        "[provider-runtime] cancel_failed",
        {
          userId: "user-1",
          executionId: "execution-1",
          errorName: "Error",
          status: 500,
        },
      ],
    ]);
  });

  it("does not report a run that ended before its cancel command", async () => {
    const answered = Promise.withResolvers<void>();
    const runtime = await startRuntime({
      cancel: (response) => {
        response
          .writeHead(400)
          .end(
            '{"error":"Execution is already terminal","code":"execution_already_terminal"}',
          );
        answered.resolve();
      },
    });
    const events = iterate(await runtime.execute({}));
    await events.next();
    await events.return!();
    await answered.promise;
    await runtime.expectCalls([
      "start execution-1",
      "stream execution-1",
      "cancel execution-1",
    ]);
    expect(runtime.reports).toEqual([]);
  });

  it("ends a pending read and cancels the run once", async () => {
    const runtime = await startRuntime();
    const events = iterate(await runtime.execute({}));
    await events.next();
    const pending = events.next();
    await soon(events.return!());
    expect(await soon(pending)).toMatchObject({ done: true });
    await runtime.expectCalls([
      "start execution-1",
      "stream execution-1",
      "cancel execution-1",
    ]);
  });

  it("cancels nothing after the last event", async () => {
    const runtime = await startRuntime({
      stream: (response) => {
        response.writeHead(200).write(failed);
      },
    });
    const caller = new AbortController();
    const events = iterate(await runtime.execute({ signal: caller.signal }));
    expect((await events.next()).value).toMatchObject({ type: "error" });
    caller.abort();
    await events.return!().catch(() => undefined);
    await runtime.expectCalls(["start execution-1", "stream execution-1"]);
  });
});
