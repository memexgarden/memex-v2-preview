import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
import {
  chatCapture,
  ScriptedProcess,
  setupCoordinator,
} from "./test-execution-coordinator-scenario";
import { openHomes } from "./test-native-homes";
import { createStoredRequest } from "./test-stored-execution";
import { ExecutionWorkspaceManager } from "./workspace-manager";

// Each test uses a real database, which is slow on a loaded machine.
vi.setConfig({ testTimeout: 20_000 });

let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;
/** Holds the homes and the workspaces of the runs. */
let root: string;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);
afterAll(() => database?.close());

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "memex-run-messages-"));
  vi.stubEnv("TMPDIR", root);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  const left = await readdir(root);
  await rm(root, { recursive: true, force: true });
  expect(left).toEqual([]);
});

type Refuse = (request: Request) => Promise<boolean> | boolean;

/** The coordinator on the database. `refuse` fails the requests that it picks. */
async function setup(
  options: Omit<
    NonNullable<Parameters<typeof setupCoordinator>[0]>,
    "request" | "realStorage"
  > = {},
) {
  const outage: { refuse?: Refuse } = {};
  const stored = await createStoredRequest(database, {
    send: async (request) =>
      (await outage.refuse?.(request.clone()))
        ? Response.json({ message: "The database is down" }, { status: 503 })
        : database.answer(request),
  });
  const savedStates: string[] = [];
  const scenario = setupCoordinator({
    ...options,
    stateHomes: openHomes(async (url) => {
      savedStates.push(String(url));
      return Response.json({});
    }),
    workspaces: new ExecutionWorkspaceManager(root),
    request: stored.request,
    realStorage: stored.storage,
  });
  const { userId, executionId } = stored.request;
  const finish = async () => {
    scenario.processes[0].answer(chatCapture.validAnswer);
    await scenario.settle();
    expect((await stored.storedExecution()).status).toBe("completed");
    const [session] = await database.query<{ path: string }>(
      "select state_bundle_path as path from public.ai_runtime_sessions where user_id = $1",
      [userId],
    );
    expect(savedStates).toEqual([expect.stringContaining(session.path)]);
  };
  return { ...stored, ...scenario, executionId, outage, finish, userId };
}

const isConnectionCheck: Refuse = ({ url, method }) =>
  method === "GET" && new URL(url).pathname.endsWith("/ai_runtime_connections");

async function setupApproval() {
  const approvalId = randomUUID();
  const scenario = await setup({
    turns: [
      (process) =>
        process.events({
          type: "approval_requested",
          approval: { id: approvalId },
        } as Parameters<ScriptedProcess["events"]>[0]),
    ],
  });
  await scenario.create();
  await expect
    .poll(() => scenario.live.some((e) => e.type === "approval_requested"))
    .toBe(true);
  return {
    ...scenario,
    decide: (decision: "approved" | "rejected", id = approvalId) =>
      runRuntimeEffect(
        scenario.coordinator.approve(scenario.userId, scenario.executionId, {
          approvalId: id,
          decision,
          decidedByUserId: scenario.userId,
          decidedAt: new Date().toISOString(),
        }),
      ),
    storedStatus: async () => {
      const [row] = await database.query<{ status: string }>(
        "select status from public.ai_runtime_approvals where id = $1",
        [approvalId],
      );
      return row.status;
    },
  };
}

describe("Approval of a provider request", () => {
  it("refuses an unknown approval and a second, different decision", async () => {
    const scenario = await setupApproval();
    const refused = "The approval is not open for this decision";
    await expect(scenario.decide("approved", randomUUID())).rejects.toThrow(
      refused,
    );
    await scenario.decide("rejected");
    await expect(scenario.decide("approved")).rejects.toThrow(refused);
    expect(scenario.processes[0].written).toEqual([{ approval: "rejected" }]);
    expect(await scenario.storedStatus()).toBe("rejected");
    await scenario.finish();
  });

  it("stays open when the connection check fails", async () => {
    const scenario = await setupApproval();
    scenario.outage.refuse = isConnectionCheck;
    await expect(scenario.decide("approved")).rejects.toThrow(
      "Could not verify provider connection",
    );
    scenario.outage.refuse = undefined;
    expect(await scenario.storedStatus()).toBe("pending");
    await scenario.decide("approved");
    expect(scenario.processes[0].written).toEqual([{ approval: "approved" }]);
    await scenario.finish();
  });

  it("comes before the answer of a provider that answers at once", async () => {
    const scenario = await setupApproval();
    const [process] = scenario.processes;
    vi.spyOn(process, "write").mockImplementation(() =>
      process.answer(chatCapture.validAnswer),
    );
    await scenario.decide("approved");
    await scenario.settle();
    const types = (await scenario.storedEvents()).map(({ type }) => type);
    const start = types.indexOf("approval_requested") + 1;
    expect(types.slice(start, start + 3)).toEqual([
      "approval_decided",
      "status",
      "message_delta",
    ]);
  });

  it("reaches the provider when its event is not saved", async () => {
    const scenario = await setupApproval();
    scenario.outage.refuse = async (request) =>
      new URL(request.url).pathname.endsWith("/append_ai_runtime_event") &&
      (await request.text()).includes("approval_decided");
    await expect(scenario.decide("approved")).rejects.toThrow();
    expect(await scenario.storedStatus()).toBe("approved");
    expect(scenario.processes[0].written).toEqual([{ approval: "approved" }]);
    scenario.processes[0].end(1);
    await scenario.settle();
  });
});

describe("Steering of a provider run", () => {
  it("does not end the run when the connection check fails", async () => {
    const scenario = await setup();
    await scenario.create();
    await expect.poll(() => scenario.processes.length).toBe(1);
    const steer = (text: string) =>
      runRuntimeEffect(
        scenario.coordinator.steer(scenario.userId, scenario.executionId, text),
      );
    scenario.outage.refuse = isConnectionCheck;
    await expect(steer("Shorter")).rejects.toThrow(
      "Could not verify provider connection",
    );
    scenario.outage.refuse = undefined;
    expect(scenario.processes[0].written).toEqual([]);
    vi.spyOn(Date, "now").mockReturnValue(Date.now());
    await Promise.all([steer("Shorter"), steer("In French")]);
    const messages = scenario.live.flatMap((event) =>
      event.type === "user_message" ? [event.messageId] : [],
    );
    expect(new Set(messages).size).toBe(2);
    await scenario.finish();
  });
});

describe("Stop of a provider that takes no messages", () => {
  beforeEach(() => {
    vi.spyOn(ScriptedProcess.prototype, "write").mockImplementation(() => {
      throw new Error("Runtime stdin is closed");
    });
  });

  it("ends the process of a running provider", async () => {
    const scenario = await setup();
    await scenario.create();
    await expect
      .poll(() => scenario.coordinator.hasActiveExecutions())
      .toBe(true);
    await expect
      .poll(() => scenario.live.some((e) => e.type === "status"))
      .toBe(true);
    await expect.poll(() => scenario.processes.length).toBe(1);
    await runRuntimeEffect(
      scenario.coordinator.cancel(scenario.userId, scenario.executionId),
    );
    expect(scenario.log).toContain("process.cancel");
    await scenario.settle();
    expect((await scenario.storedExecution()).status).toBe("cancelled");
  });

  it("saves the end of a run that was stopped while its provider started", async () => {
    const processStart = Promise.withResolvers<void>();
    const scenario = await setup({
      onProcessStart: () => processStart.promise,
    });
    await scenario.create();
    await expect.poll(() => scenario.log).toContain("process.start");
    await runRuntimeEffect(
      scenario.coordinator.cancel(scenario.userId, scenario.executionId),
    );
    processStart.resolve();
    await scenario.settle();
    expect((await scenario.storedExecution()).status).toBe("cancelled");
    expect(scenario.live.at(-1)).toMatchObject({
      type: "error",
      error: { code: "cancelled" },
    });
  });
});
