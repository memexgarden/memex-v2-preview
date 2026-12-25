import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { json } from "node:stream/consumers";
import { setImmediate } from "node:timers/promises";
import { Effect, References } from "effect";
import { expect, it, onTestFinished } from "vitest";
import type {
  AiExecutionEvent,
  AiExecutionStartRequest,
} from "@app/common/features/ai-runtime/services/types";
import { ProviderRuntimeService } from "@app/common/features/ai-runtime/services/provider-runtime-service";
import { createProviderRuntimeTaskExecutor } from "~/features/core/live/create-provider-runtime-task-executor";
import { ProviderRuntimeTaskLogic } from "./provider-runtime-task-logic";
import {
  RequestCancelledError,
  runBoundaryEffect,
} from "~/features/core/utils/boundary-effect";

type Step = "start" | "stream" | "event";

/**
 * A provider runtime behind the real HTTP client. As the real one, it runs each
 * accepted start to its end, unless a cancel command names its execution. It
 * holds its answer at `holdAt`, so a caller can leave during that step.
 */
async function startRuntime(holdAt?: Step) {
  const accepted: string[] = [];
  const cancelled: string[] = [];
  const held = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const firstCancel = Promise.withResolvers<void>();
  const hold = async (step: Step) => {
    if (step !== holdAt) return;
    held.resolve();
    await release.promise;
  };
  const envelope = (executionId: string) => ({
    version: 1 as const,
    id: crypto.randomUUID(),
    executionId,
    sequence: 1,
    occurredAt: new Date().toISOString(),
    provider: "codex" as const,
  });
  const send = (response: ServerResponse, event: AiExecutionEvent) =>
    response.write(`${JSON.stringify(event)}\n`);

  const server = createServer((request, response) => {
    void (async () => {
      const [, , id = "", command] = request.url!.split("/");
      if (request.method === "GET") {
        await hold("stream");
        response.writeHead(200, { "Content-Type": "application/x-ndjson" });
        send(response, { ...envelope(id), type: "status", status: "running" });
        await hold("event");
        send(response, {
          ...envelope(id),
          type: "completed",
          result: {
            version: 1,
            executionId: id,
            status: "completed",
            output: { type: "text", text: "A paid answer" },
            citations: [],
            artifacts: [],
            stateChanges: {},
          },
        });
        response.end();
        return;
      }
      if (command === "cancel") {
        cancelled.push(id);
        firstCancel.resolve();
        response.writeHead(202).end("{}");
        return;
      }
      const { executionId } = (await json(request)) as AiExecutionStartRequest;
      accepted.push(executionId!);
      await hold("start");
      response
        .writeHead(202)
        .end(JSON.stringify({ execution: { id: executionId } }));
    })();
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    release.resolve();
    server.close();
    server.closeAllConnections();
  });

  const providerRuntime = new ProviderRuntimeService({
    serviceUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    internalToken: "runtime-token",
  });
  const execute = createProviderRuntimeTaskExecutor({ providerRuntime });
  const input = {
    userId: "user-1",
    taskKind: "chat" as const,
    input: "Rank these pages",
    instructionProfile: { id: "rank", version: "1", instructions: "Rank" },
  };
  const run = (signal?: AbortSignal) => execute({ ...input, signal });
  return {
    run,
    input,
    providerRuntime,
    accepted,
    cancelled,
    held: held.promise,
    release: () => release.resolve(),
    firstCancel: firstCancel.promise,
  };
}

it.each<Step>(["start", "stream", "event"])(
  "releases a caller that leaves during the %s step and cancels its one run",
  async (step) => {
    const runtime = await startRuntime(step);
    const caller = new AbortController();
    const result = runtime.run(caller.signal);
    await runtime.held;

    caller.abort();
    await expect(result).rejects.toThrow();
    runtime.release();
    await runtime.firstCancel;

    expect(runtime.accepted).toHaveLength(1);
    expect(runtime.cancelled).toEqual(runtime.accepted);
  },
);

it("starts nothing for a caller that left before the start", async () => {
  const runtime = await startRuntime();
  await expect(runtime.run(AbortSignal.abort())).rejects.toBeInstanceOf(
    RequestCancelledError,
  );
  expect(runtime.accepted).toEqual([]);
});

it("returns the answer of one run under its accepted ID and cancels nothing", async () => {
  const runtime = await startRuntime();
  const caller = new AbortController();
  const result = await runtime.run(caller.signal);
  caller.abort();

  expect(runtime.accepted).toHaveLength(1);
  expect(result).toMatchObject({
    executionId: runtime.accepted[0],
    outputText: "A paid answer",
  });
  expect(runtime.cancelled).toEqual([]);
});

/** Stops a task some steps after its start gave the events. */
async function leaveAfterStart(steps: number) {
  const runtime = await startRuntime("event");
  const caller = new AbortController();
  const seen = { startWasStopped: false, reads: 0 };
  const leave = async () => {
    for (let step = 0; step < steps; step += 1) await setImmediate();
    caller.abort();
  };
  const executeTaskForUser: ProviderRuntimeService["executeTaskForUser"] =
    async (params) => {
      const events = await runtime.providerRuntime.executeTaskForUser(params);
      const iterator = events[Symbol.asyncIterator]();
      const next = iterator.next.bind(iterator);
      iterator.next = () => {
        seen.reads += 1;
        return next();
      };
      params.signal?.addEventListener("abort", () => {
        seen.startWasStopped = true;
      });
      void leave();
      return events;
    };
  const logic = new ProviderRuntimeTaskLogic({
    services: { providerRuntime: { executeTaskForUser } as never },
  });
  await expect(
    runBoundaryEffect(
      logic
        .executeProviderRuntimeTask(runtime.input)
        // The task pauses after each step, so that a stop can come between them.
        .pipe(Effect.provideService(References.MaxOpsBeforeYield, 1)),
      { signal: caller.signal },
    ),
  ).rejects.toBeInstanceOf(RequestCancelledError);
  await runtime.firstCancel;
  expect(runtime.accepted).toHaveLength(1);
  expect(runtime.cancelled).toEqual(runtime.accepted);
  return seen;
}

it("cancels a run at each step between the end of its start and its first read", async () => {
  const stops: Awaited<ReturnType<typeof leaveAfterStart>>[] = [];
  while (!stops.at(-1)?.reads && stops.length < 50)
    stops.push(await leaveAfterStart(stops.length));

  // At least one stop came after the start and before the first read.
  expect(stops).toContainEqual({ startWasStopped: false, reads: 0 });
  expect(stops.at(-1)?.reads).toBeGreaterThan(0);
});
