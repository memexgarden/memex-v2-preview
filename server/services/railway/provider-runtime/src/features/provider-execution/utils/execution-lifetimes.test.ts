import { createServer, type Server } from "node:http";
import { Effect, Exit, Scope } from "effect";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { AiExecutionEvent } from "../../core/types";
import { answerWithActivity } from "../../core/utils/request-activity";
import { sendRequest } from "../../core/utils/request-test-helpers";
import {
  createRuntimeScope,
  runRuntimeEffect,
} from "../../core/utils/runtime-scope";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import { handleExecutionRequest } from "../handlers/execution-routes";
import { ExecutionRequestLogic } from "../logic/execution-request-logic";
import { streamExecution } from "./stream-execution";
import {
  setupCoordinator,
  type CoordinatorOptions,
} from "./test-execution-coordinator-scenario";
import { chatCapture } from "./test-stored-execution";

// Each test uses a real database, which is slow on a loaded machine.
vi.setConfig({ testTimeout: 20_000, expect: { poll: { timeout: 10_000 } } });

const { validAnswer } = chatCapture;
let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);
afterAll(() => database?.close());

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function parseEvents(chunks: string[]): AiExecutionEvent[] {
  return chunks
    .join("")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as AiExecutionEvent);
}

/** A run whose provider works, with a server for its readers. */
async function createStreamHarness(send?: CoordinatorOptions["send"]) {
  const processScope = createRuntimeScope();
  const scenario = await setupCoordinator(database, { send, processScope });
  const { coordinator, events: eventPublisher, storage, userId } = scenario;
  let activeSubscriptions = 0;
  const originalSubscribe = eventPublisher.subscribe.bind(eventPublisher);
  vi.spyOn(eventPublisher, "subscribe").mockImplementation(
    (executionId, listener) => {
      activeSubscriptions += 1;
      const unsubscribe = originalSubscribe(executionId, listener);
      let detached = false;
      return () => {
        if (detached) return;
        detached = true;
        activeSubscriptions -= 1;
        unsubscribe();
      };
    },
  );
  const executionRequests = new ExecutionRequestLogic({
    storage,
    createForTask: () =>
      Effect.die(new Error("createForTask unused in stream harness")),
    resolveForExecution: () =>
      Effect.die(new Error("resolveForExecution unused in stream harness")),
  });

  const activity = { active: 0 };
  const server: Server = createServer((request, response) => {
    void answerWithActivity({
      request,
      response,
      processScope,
      beginActive: () => {
        activity.active += 1;
        return () => {
          activity.active -= 1;
        };
      },
      handle: (req, res) =>
        handleExecutionRequest(
          {
            executionRequests,
            executionCoordinator: coordinator,
            streamExecution: (streamParams) =>
              streamExecution({
                ...streamParams,
                executionRequests,
                eventPublisher,
                storage,
                processScope,
              }),
          },
          {
            request: req,
            response: res,
            url: new URL(req.url ?? "/", "http://runtime.test"),
            auth: { userId, isServiceAuthenticated: false },
          },
        ).pipe(
          Effect.asVoid,
          Effect.catch((error) =>
            Effect.sync(() => {
              const message =
                error instanceof Error ? error.message : String(error);
              res.writeHead(400, { "Content-Type": "application/json" });
              res.end(JSON.stringify({ error: message }));
            }),
          ),
        ),
    });
  });

  const process = await scenario.start();
  const openStream = (after = 0) =>
    sendRequest(
      server,
      "GET",
      `/executions/${scenario.request.executionId}/stream?after=${after}`,
    );

  return {
    ...scenario,
    process,
    processScope,
    activity,
    getActiveSubscriptions: () => activeSubscriptions,
    openStream,
  };
}

describe("provider-runtime coordinator and attempt Effect scopes", () => {
  it("leaves an admitted execution running to completion after subscribers detach", async () => {
    const scenario = await setupCoordinator(database);
    const process = await scenario.start();

    const seen: AiExecutionEvent[] = [];
    const unsubscribe = scenario.events.subscribe(
      scenario.request.executionId,
      (event) => {
        seen.push(event);
      },
    );
    process.delta("Part one. ");
    await expect
      .poll(() => seen.some((event) => event.type === "message_delta"))
      .toBe(true);
    const countBeforeDetach = seen.length;

    unsubscribe();
    expect(scenario.coordinator.hasActiveExecutions()).toBe(true);
    expect(process.stops).toBe(0);

    process.answer(validAnswer);
    await scenario.settle();
    expect(seen).toHaveLength(countBeforeDetach);
    expect((await scenario.storedExecution()).status).toBe("completed");
    expect((await scenario.storedEvents()).at(-1)?.type).toBe("completed");
    const messages = await scenario.storedMessages();
    expect(messages.map(({ role }) => role)).toEqual(["user", "assistant"]);
  });

  it("targets an active execution at most once on repeated authorized Stop and ignores unauthorized Stop", async () => {
    const scenario = await setupCoordinator(database);
    const process = await scenario.start();

    await scenario.stop(await database.createUser());
    expect(process.stops).toBe(0);

    await Promise.all([scenario.stop(), scenario.stop()]);
    expect(process.stops).toBe(1);

    process.end(1);
    await scenario.settle();
    expect((await scenario.storedExecution()).status).toBe("cancelled");
    await expect(scenario.stop()).rejects.toThrow(
      "Execution is already terminal",
    );
  });

  it("cancels immediately when conversation restart overtakes a user Stop without duplicate cancel writes", async () => {
    const scenario = await setupCoordinator(database, {
      turns: [undefined, (process) => process.answer(validAnswer)],
    });
    const firstProcess = await scenario.start();
    await scenario.stop();
    expect(firstProcess.stops).toBe(1);
    expect(scenario.log).not.toContain("process.cancel");

    // The chat moves to another provider account.
    const next = scenario.nextRequest({
      connectionId: await scenario.connect(),
    });
    const before = scenario.log.length;
    const start = performance.now();
    await scenario.create(next);
    // A Stop alone gives the provider 5 seconds.
    expect(performance.now() - start).toBeLessThan(5_000);
    const restartLog = scenario.log.slice(before);
    expect(restartLog).toContain("process.cancel");
    // The old run ends before the chat gets its new session.
    expect(restartLog.indexOf("execution cancelled")).toBeGreaterThan(-1);
    expect(restartLog.indexOf("execution cancelled")).toBeLessThan(
      restartLog.indexOf("restart_ai_runtime_session"),
    );
    expect(firstProcess.stops).toBe(1);
    await scenario.settle();
    expect((await scenario.storedExecution()).status).toBe("cancelled");
    expect((await scenario.storedExecution(next.executionId)).status).toBe(
      "completed",
    );
  });

  it("aborts an in-flight provider launch and disposes late-acquired resources when processScope closes", async () => {
    const processScope = createRuntimeScope();
    const processStart = Promise.withResolvers<void>();
    const scenario = await setupCoordinator(database, {
      processScope,
      onProcessStart: () => processStart.promise,
    });
    await scenario.create();
    await expect.poll(() => scenario.launches.length).toBe(1);

    let closed = false;
    const closing = runRuntimeEffect(Scope.close(processScope, Exit.void)).then(
      () => {
        closed = true;
      },
    );
    await expect.poll(() => scenario.launches[0].signal?.aborted).toBe(true);
    // The clean-up comes next. The command can still use its home and
    // workspace, so it must wait.
    await expect.poll(() => scenario.log).toContain("chat final");
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(scenario.log).not.toContain("session released");
    expect(await scenario.openFiles()).toHaveLength(2);
    expect(closed).toBe(false);

    processStart.resolve();
    await closing;
    await scenario.settle();
    expect(scenario.processes).toEqual([]);
    expect(scenario.log).toContain("process.cancel");
    expect(await scenario.openFiles()).toEqual([]);
    expect(await scenario.storedLeases()).toEqual([{ lease: null }]);
  });
});

const outline = (events: { sequence: number; type: string }[]) =>
  events.map(({ sequence, type }) => [sequence, type]);

const isReplayRead = ({ method, url }: Request) =>
  method === "GET" && new URL(url).searchParams.has("sequence");

describe("provider-runtime stream subscriber Effect scopes", () => {
  it("detaches only a disconnecting subscriber and isolates other active readers", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const harness = await createStreamHarness();

    const first = harness.openStream();
    const second = harness.openStream();
    await expect.poll(() => harness.getActiveSubscriptions()).toBe(2);

    harness.process.delta("Shared prefix. ");
    await expect
      .poll(() =>
        parseEvents(first.chunks).some((e) => e.type === "message_delta"),
      )
      .toBe(true);
    await expect
      .poll(() =>
        parseEvents(second.chunks).some((e) => e.type === "message_delta"),
      )
      .toBe(true);
    const firstSnapshotCount = parseEvents(first.chunks).length;

    first.response.destroy();
    await expect.poll(() => harness.getActiveSubscriptions()).toBe(1);
    expect(first.response.listenerCount("close")).toBe(0);

    harness.process.answer(validAnswer);
    await second.finished;
    await harness.settle();

    expect(harness.getActiveSubscriptions()).toBe(0);
    expect(parseEvents(first.chunks)).toHaveLength(firstSnapshotCount);
    expect(outline(parseEvents(second.chunks))).toEqual(
      outline(await harness.storedEvents()),
    );
    expect((await harness.storedExecution()).status).toBe("completed");
  });

  it("releases a subscriber that disconnects while event replay is still loading", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const replay = Promise.withResolvers<void>();
    // The start of a run also reads its events.
    let isStarted = false;
    const harness = await createStreamHarness(async (request) => {
      if (isStarted && isReplayRead(request)) await replay.promise;
      return database.answer(request);
    });
    isStarted = true;

    const reader = harness.openStream();
    await expect.poll(() => harness.getActiveSubscriptions()).toBe(1);

    reader.response.destroy();
    await expect.poll(() => harness.getActiveSubscriptions()).toBe(0);
    expect(reader.response.listenerCount("close")).toBe(0);
    replay.resolve();
    await expect.poll(() => harness.activity.active).toBe(0);
    expect(reader.chunks).toEqual([]);

    harness.process.answer(validAnswer);
    await harness.settle();
    expect((await harness.storedExecution()).status).toBe("completed");
  });

  it("deduplicates live events already covered by replay and closes immediately on a terminal cursor", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let onReplay: (() => Promise<void>) | undefined;
    const harness = await createStreamHarness(async (request) => {
      if (isReplayRead(request)) {
        const run = onReplay;
        onReplay = undefined;
        await run?.();
      }
      return database.answer(request);
    });

    // The first reader left after the second event.
    harness.process.delta("Earlier. ");
    await expect
      .poll(() => harness.live.some(({ type }) => type === "message_delta"))
      .toBe(true);
    const lastSeen = harness.live.at(-1)!.sequence;
    // The database saves the next event before it answers the replay.
    onReplay = async () => {
      const count = harness.live.length;
      harness.process.delta("Replayed. ");
      await expect
        .poll(async () => (await harness.storedEvents()).length)
        .toBeGreaterThan(count);
    };

    const resumed = harness.openStream(lastSeen);
    await expect
      .poll(() => parseEvents(resumed.chunks).map(({ type }) => type))
      .toEqual(["message_delta"]);
    harness.process.answer(validAnswer);
    await resumed.finished;
    await harness.settle();
    const stored = await harness.storedEvents();
    expect(stored.at(-1)?.type).toBe("completed");
    expect(outline(parseEvents(resumed.chunks))).toEqual(
      outline(stored.filter(({ sequence }) => sequence > lastSeen)),
    );

    const caughtUp = harness.openStream(stored.at(-1)!.sequence);
    await caughtUp.finished;
    expect(parseEvents(caughtUp.chunks)).toEqual([]);
    expect(harness.getActiveSubscriptions()).toBe(0);
  });

  it("closes active subscriber streams cleanly when the process scope closes", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const harness = await createStreamHarness();

    const reader = harness.openStream();
    await expect.poll(() => harness.getActiveSubscriptions()).toBe(1);

    await runRuntimeEffect(Scope.close(harness.processScope, Exit.void));
    await reader.finished;
    await harness.settle();
    expect(harness.getActiveSubscriptions()).toBe(0);
    expect(reader.response.listenerCount("close")).toBe(0);
  });
});
