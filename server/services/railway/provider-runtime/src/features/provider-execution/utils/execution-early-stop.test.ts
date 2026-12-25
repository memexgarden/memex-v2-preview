import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Effect } from "effect";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { writeExecutionError } from "../handlers/execution-errors";
import { handleExecutionRequest } from "../handlers/execution-routes";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import {
  chatCapture,
  setupCoordinator,
} from "./test-execution-coordinator-scenario";
import { createStoredRequest } from "./test-stored-execution";

// Each test uses a real database, which is slow on a loaded machine.
vi.setConfig({ testTimeout: 20_000 });

let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);
afterAll(() => database?.close());
beforeEach(() => {
  vi.spyOn(console, "warn").mockReturnValue(undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function setup(send?: typeof database.answer) {
  const stored = await createStoredRequest(database, { send });
  const scenario = setupCoordinator({
    request: stored.request,
    realStorage: stored.storage,
    turns: [(process) => process.answer(chatCapture.validAnswer)],
  });
  const { executionId } = stored.request;
  return {
    ...stored,
    ...scenario,
    stop: (userId = stored.userId, id = executionId) =>
      runRuntimeEffect(scenario.coordinator.cancel(userId, id)),
  };
}

it("ends a run whose Stop came before its row, without a provider", async () => {
  const scenario = await setup();
  await scenario.stop();
  expect(await scenario.storedExecution()).toBeUndefined();

  await scenario.create();
  await scenario.settle();

  expect(scenario.log).not.toContain("process.start");
  expect(scenario.log).not.toContain("credential.acquire");
  expect(await scenario.storedExecution()).toMatchObject({
    status: "cancelled",
    error: { code: "cancelled" },
  });
  const events = await scenario.storedEvents();
  expect(events.filter(({ type }) => type === "error")).toHaveLength(1);
  const messages = await scenario.storedMessages();
  expect(messages.map(({ role }) => role)).toContain("user");
  // The place in the capacity limits is free again.
  expect(scenario.coordinator.hasActiveExecutions()).toBe(false);
});

it("finds a run that is saved while the Stop looks for it", async () => {
  const missed = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let isFirstRead = true;
  const scenario = await setup(async (request) => {
    const answer = await database.answer(request);
    const { pathname } = new URL(request.url);
    if (
      isFirstRead &&
      request.method === "GET" &&
      pathname.endsWith("ai_runtime_executions")
    ) {
      isFirstRead = false;
      missed.resolve();
      await release.promise;
    }
    return answer;
  });
  const stopped = scenario.stop();
  await missed.promise;
  await scenario.create();
  release.resolve();
  await stopped;
  await scenario.settle();
  expect((await scenario.storedExecution()).status).toBe("cancelled");
});

it("ignores the Stop of another user and does not show that a run exists", async () => {
  const scenario = await setup();
  const other = await database.createUser();
  const unknown = await scenario.stop(other, randomUUID());
  expect(await scenario.stop(other)).toBe(unknown);

  await scenario.create();
  expect(await scenario.stop(other)).toBe(unknown);
  await scenario.settle();
  expect(scenario.processes).toHaveLength(1);
  expect((await scenario.storedExecution()).status).toBe("completed");
  expect(await scenario.stop(other)).toBe(unknown);
});

it("runs a start that comes after the Stop has expired", async () => {
  const scenario = await setup();
  vi.useFakeTimers({ toFake: ["Date"] });
  await scenario.stop();
  vi.setSystemTime(Date.now() + 35 * 60_000);
  await scenario.create();
  await scenario.settle();
  expect(scenario.processes).toHaveLength(1);
  expect((await scenario.storedExecution()).status).toBe("completed");
});

it("refuses the Stop of a run that has ended with its own code", async () => {
  const scenario = await setup();
  await scenario.create();
  await scenario.settle();
  expect((await scenario.storedExecution()).status).toBe("completed");

  const server = createServer((request, response) => {
    void runRuntimeEffect(
      handleExecutionRequest(
        { executionCoordinator: scenario.coordinator } as unknown as Parameters<
          typeof handleExecutionRequest
        >[0],
        {
          request,
          response,
          url: new URL(request.url!, "http://runtime.test"),
          auth: { userId: scenario.userId },
        } as Parameters<typeof handleExecutionRequest>[1],
      ).pipe(
        Effect.catch((error) =>
          Effect.sync(() => writeExecutionError(response, error)),
        ),
      ),
    );
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  const { port } = server.address() as AddressInfo;
  const answer = await fetch(
    `http://127.0.0.1:${port}/executions/${scenario.request.executionId}/cancel`,
    { method: "POST" },
  );

  expect(answer.status).toBe(400);
  expect(await answer.json()).toEqual({
    error: "Execution is already terminal",
    code: "execution_already_terminal",
  });
  expect((await scenario.storedExecution()).status).toBe("completed");
});
