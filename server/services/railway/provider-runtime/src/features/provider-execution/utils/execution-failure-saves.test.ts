import { chmodSync } from "node:fs";
import { readdir } from "node:fs/promises";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import type { CodexProcess } from "./test-codex-process";
import { setupCoordinator } from "./test-execution-coordinator-scenario";
import {
  createStoredRequest,
  refuseWrites,
  subscriptionCredential,
} from "./test-stored-execution";

// Each test uses a real database, which is slow on a loaded machine.
vi.setConfig({ testTimeout: 20_000, expect: { poll: { timeout: 10_000 } } });

let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);
afterAll(() => database?.close());

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const crash = (process: CodexProcess) => process.end(1);

/** The session of the next run gets a state that the run has to restore. */
async function saveSessionState({
  storage,
  userId,
  request,
}: Awaited<ReturnType<typeof setupCoordinator>>) {
  const connection = await runRuntimeEffect(
    storage.getConnection(userId, request.connectionId),
  );
  const session = await runRuntimeEffect(
    storage.createSession({ userId, connection, request }),
  );
  await database.query(
    "update public.ai_runtime_sessions set state_bundle_path = 'saved/1', state_generation = 1 where id = $1",
    [session.id],
  );
}

describe("The end of a provider run whose clean-up fails", () => {
  const refuseRelease = (times?: number) =>
    refuseWrites(database, {
      target: "ai_runtime_sessions",
      matches: (body) => body.lease_token === null,
      times,
    });

  it("gives the session back after the first release fails", async () => {
    const scenario = await setupCoordinator(database, {
      turns: [crash],
      send: refuseRelease(1),
    });
    await scenario.run();
    expect(await scenario.storedLeases()).toEqual([{ lease: null }]);
  });

  it("reports a session that stays locked, and removes the files", async () => {
    const scenario = await setupCoordinator(database, {
      turns: [crash],
      send: refuseRelease(),
    });
    const { id: executionId } = await scenario.run();
    expect(console.error).toHaveBeenCalledWith(
      "Provider run clean-up failed",
      expect.objectContaining({ executionId, resource: "session lease" }),
    );
    expect(scenario.launches).toHaveLength(1);
    expect(await scenario.openFiles()).toEqual([]);
  });

  it("removes the home of a credential whose run cannot start", async () => {
    const scenario = await setupCoordinator(database, {
      connection: {
        authMode: "subscription",
        credential: subscriptionCredential,
      },
      objectStorage: async () =>
        Response.json(
          { message: "The saved state is broken" },
          { status: 500 },
        ),
    });
    await saveSessionState(scenario);
    await scenario.run();
    expect(scenario.launches).toEqual([]);
    expect((await scenario.storedExecution()).status).toBe("failed");
    const entries = await readdir(scenario.files, { recursive: true });
    expect(entries.filter((entry) => entry.endsWith("home"))).toEqual([]);
  });

  it("reports files that stay on the disk", async () => {
    const scenario = await setupCoordinator(database, {
      turns: [
        (process) => {
          // Nothing in this folder can be removed any more.
          chmodSync(scenario.files, 0o500);
          process.end(1);
        },
      ],
    });
    const { id: executionId } = await scenario.run();
    expect(await scenario.openFiles()).toHaveLength(2);
    for (const resource of ["workspace", "native home"]) {
      expect(console.error).toHaveBeenCalledWith(
        "Provider run clean-up failed",
        { executionId, resource, errorType: "EACCES" },
      );
    }
    expect(await scenario.storedLeases()).toEqual([{ lease: null }]);
  });
});

describe("A failed provider run whose failure cannot be saved", () => {
  const refuseFailure = (times?: number) =>
    refuseWrites(database, {
      target: "ai_runtime_executions",
      matches: (body) => body.status === "failed",
      times,
    });

  it("saves the status after the first try fails", async () => {
    const scenario = await setupCoordinator(database, {
      turns: [crash],
      send: refuseFailure(1),
    });
    await scenario.run();
    expect((await scenario.storedExecution()).status).toBe("failed");
    expect((await scenario.storedEvents()).at(-1)?.type).toBe("error");
  });

  it("sends the final error when the status is never saved", async () => {
    const scenario = await setupCoordinator(database, {
      turns: [crash],
      send: refuseFailure(),
    });
    await scenario.run();
    expect(scenario.live.at(-1)?.type).toBe("error");
    expect((await scenario.storedEvents()).at(-1)?.type).toBe("error");
  });

  it("asks for a new sign-in when the event is not saved", async () => {
    const scenario = await setupCoordinator(database, {
      connection: {
        authMode: "subscription",
        credential: subscriptionCredential,
      },
      send: refuseWrites(database, {
        target: "append_ai_runtime_event",
        matches: (body) =>
          JSON.stringify(body).includes("waiting_for_authentication"),
      }),
      turns: [
        (process) => {
          process.line("stderr", "401 token_expired: please sign in again");
          process.end(1);
        },
      ],
    });
    await scenario.run();
    expect((await scenario.storedExecution()).status).toBe(
      "waiting_for_authentication",
    );
    const [connection] = await database.query<{ status: string }>(
      "select status from public.ai_runtime_connections where user_id = $1",
      [scenario.userId],
    );
    expect(connection.status).toBe("reauthentication_required");
  });
});

describe("A run that restores an earlier state", () => {
  /** A stored session whose state is in an object storage that never answers. */
  async function restoreFromSilentStorage() {
    const requests: AbortSignal[] = [];
    const scenario = await setupCoordinator(database, {
      objectStorage: (_url, init) =>
        new Promise((_resolve, reject) => {
          const signal = init?.signal ?? new AbortController().signal;
          requests.push(signal);
          signal.addEventListener("abort", () => reject(signal.reason));
        }),
    });
    await saveSessionState(scenario);
    await scenario.create();
    await expect.poll(() => requests.length).toBe(1);
    return { ...scenario, requests };
  }

  it("ends the download when the user stops the run", async () => {
    const scenario = await restoreFromSilentStorage();
    await scenario.stop();
    await scenario.settle();
    expect(scenario.requests[0].aborted).toBe(true);
    expect(await scenario.storedExecution()).toMatchObject({
      status: "cancelled",
      error: { code: "cancelled" },
    });
    expect(scenario.launches).toEqual([]);
  });
});

it("gives a readable text to a failure without a message", async () => {
  const scenario = await setupCoordinator(database, {
    onProcessStart: () => Promise.reject(new Error("")),
  });
  await scenario.run();
  expect(await scenario.storedExecution()).toMatchObject({
    status: "failed",
    error: { message: "The request failed. Try again." },
  });
});

describe("Stop from another replica", () => {
  it("ends the run where it works", async () => {
    const owner = await setupCoordinator(database);
    const other = await setupCoordinator(database, { stored: owner });
    const process = await owner.start();

    await other.stop();
    await expect.poll(() => process.stops).toBe(1);
    process.end(1);
    await owner.settle();
    expect((await owner.storedExecution()).status).toBe("cancelled");
    expect((await owner.storedEvents()).at(-1)?.type).toBe("error");
  });

  /** Another replica saved a Stop, and the run cannot read it yet. */
  async function setupUnreadStop() {
    let stopRead = Promise.resolve();
    let approvalRefusals = 0;
    const owner = await setupCoordinator(database, {
      send: async (request) => {
        if (request.method === "GET" && request.url.includes("eq.cancelled"))
          await stopRead;
        const answer = await database.answer(request);
        if (request.url.includes("/ai_runtime_approvals") && !answer.ok)
          approvalRefusals += 1;
        return answer;
      },
    });
    const other = await setupCoordinator(database, { stored: owner });
    const process = await owner.start();
    const { promise, resolve: allowStopRead } = Promise.withResolvers<void>();
    stopRead = promise;
    await other.stop();
    return {
      ...owner,
      process,
      allowStopRead,
      approvalRefusals: () => approvalRefusals,
    };
  }

  it("stays saved when the run asks for an approval before it reads the Stop", async () => {
    const run = await setupUnreadStop();
    run.process.requestApproval();
    await expect.poll(run.approvalRefusals).toBe(1);
    expect((await run.storedExecution()).status).toBe("cancelled");

    run.allowStopRead();
    await run.settle();
    expect(run.process.decisions).toEqual([]);
    expect(await run.storedExecution()).toMatchObject({
      status: "cancelled",
      error: { code: "cancelled" },
    });
  });

  it("is the reported end when the provider ends before the run reads the Stop", async () => {
    const run = await setupUnreadStop();
    run.process.end(1);
    run.allowStopRead();
    await run.settle();
    expect(await run.storedExecution()).toMatchObject({
      status: "cancelled",
      error: { code: "cancelled" },
    });
    expect((await run.storedEvents()).at(-1)?.type).toBe("error");
  });

  it("ends a run whose replica is gone", async () => {
    const stored = await createStoredRequest(database);
    const { request, storage, userId } = stored;
    const connection = await runRuntimeEffect(
      storage.getConnection(userId, request.connectionId),
    );
    const session = await runRuntimeEffect(
      storage.createSession({ userId, connection, request }),
    );
    await runRuntimeEffect(
      storage.createExecution({ request, connection, session }),
    );
    const scenario = await setupCoordinator(database, { stored });
    await scenario.stop();
    expect(await stored.storedExecution()).toMatchObject({
      status: "cancelled",
      error: { code: "cancelled" },
    });
  });
});
