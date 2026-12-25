import { randomUUID } from "node:crypto";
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
  setupCoordinator,
  type CoordinatorOptions,
} from "./test-execution-coordinator-scenario";
import { chatCapture } from "./test-stored-execution";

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

type Refuse = (request: Request) => Promise<boolean> | boolean;

/** The coordinator on the database. `refuse` fails the requests that it picks. */
async function setup(options: CoordinatorOptions = {}) {
  const outage: { refuse?: Refuse } = {};
  const scenario = await setupCoordinator(database, {
    ...options,
    send: async (request) =>
      (await outage.refuse?.(request.clone()))
        ? Response.json({ message: "The database is down" }, { status: 503 })
        : database.answer(request),
  });
  const finish = async () => {
    scenario.processes[0].answer(chatCapture.validAnswer);
    await scenario.settle();
    expect((await scenario.storedExecution()).status).toBe("completed");
    const [{ bundle }] = await scenario.storedSessions();
    expect([...scenario.savedStates.keys()]).toEqual([
      expect.stringContaining(bundle!),
    ]);
    expect(await scenario.openFiles()).toEqual([]);
  };
  return { ...scenario, outage, finish };
}

const isConnectionCheck: Refuse = ({ url, method }) =>
  method === "GET" && new URL(url).pathname.endsWith("/ai_runtime_connections");

async function setupApproval() {
  const scenario = await setup();
  const { userId, request } = scenario;
  const process = await scenario.start();
  process.requestApproval();
  const findApproval = () =>
    scenario.live.find((event) => event.type === "approval_requested");
  await expect.poll(findApproval).toBeDefined();
  const { id: approvalId } = findApproval()!.approval;
  return {
    ...scenario,
    process,
    decide: (decision: "approved" | "rejected", id = approvalId) =>
      runRuntimeEffect(
        scenario.coordinator.approve(userId, request.executionId, {
          approvalId: id,
          decision,
          decidedByUserId: userId,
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
    expect(scenario.process.decisions).toEqual(["decline"]);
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
    expect(scenario.process.decisions).toEqual(["accept"]);
    await scenario.finish();
  });

  it("comes before the answer of a provider that answers at once", async () => {
    const scenario = await setupApproval();
    const { process } = scenario;
    const write = process.write.bind(process);
    vi.spyOn(process, "write").mockImplementation((message) => {
      write(message);
      process.answer(chatCapture.validAnswer);
    });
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
    expect(scenario.process.decisions).toEqual(["accept"]);
    scenario.process.end(1);
    await scenario.settle();
  });
});

describe("Steering of a provider run", () => {
  it("does not end the run when the connection check fails", async () => {
    const scenario = await setup();
    const { userId, request } = scenario;
    const process = await scenario.start();
    const steer = (text: string) =>
      runRuntimeEffect(
        scenario.coordinator.steer(userId, request.executionId, text),
      );
    scenario.outage.refuse = isConnectionCheck;
    await expect(steer("Shorter")).rejects.toThrow(
      "Could not verify provider connection",
    );
    scenario.outage.refuse = undefined;
    expect(process.steers).toEqual([]);
    vi.spyOn(Date, "now").mockReturnValue(Date.now());
    await Promise.all([steer("Shorter"), steer("In French")]);
    expect(process.steers.toSorted()).toEqual(["In French", "Shorter"]);
    const messages = scenario.live.flatMap((event) =>
      event.type === "user_message" ? [event.messageId] : [],
    );
    expect(new Set(messages).size).toBe(2);
    await scenario.finish();
  });
});

describe("Stop of a provider that takes no messages", () => {
  it("ends the process of a running provider", async () => {
    const scenario = await setup();
    const process = await scenario.start();
    vi.spyOn(process, "write").mockImplementation(() => {
      throw new Error("Runtime stdin is closed");
    });
    await scenario.stop();
    expect(scenario.log).toContain("process.cancel");
    await scenario.settle();
    expect((await scenario.storedExecution()).status).toBe("cancelled");
    expect(await scenario.openFiles()).toEqual([]);
  });

  it("saves the end of a run that was stopped while its provider started", async () => {
    const processStart = Promise.withResolvers<void>();
    const scenario = await setup({
      onProcessStart: () => processStart.promise,
    });
    await scenario.create();
    await expect.poll(() => scenario.launches.length).toBe(1);
    await scenario.stop();
    expect(scenario.log).not.toContain("process.cancel");
    processStart.resolve();
    await scenario.settle();
    // The turn did not start.
    expect(scenario.processes).toEqual([]);
    expect((await scenario.storedExecution()).status).toBe("cancelled");
    expect(scenario.live.at(-1)).toMatchObject({
      type: "error",
      error: { code: "cancelled" },
    });
    expect(await scenario.openFiles()).toEqual([]);
  });
});
