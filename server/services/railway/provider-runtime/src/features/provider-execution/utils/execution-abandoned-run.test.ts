import { randomUUID } from "node:crypto";
import { inspect } from "node:util";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import {
  chatCapture,
  setupCoordinator,
  type ScriptedProcess,
} from "./test-execution-coordinator-scenario";
import { createStoredRequest } from "./test-stored-execution";

// Each test uses a real database, which is slow on a loaded machine.
vi.setConfig({ testTimeout: 30_000 });

const PARTIAL_ANSWER = "The first half of the answer";
const STOPPED =
  "The answer stopped because the AI service restarted or lost its connection. Send your message again to continue.";
const BUSY =
  "The previous answer in this chat is not finished yet. Try again in a moment.";
const RENEWAL = "/rpc/acquire_ai_runtime_session_lease";

let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;
type StoredRequest = Awaited<ReturnType<typeof createStoredRequest>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);
afterAll(() => database?.close());
afterEach(() => {
  vi.restoreAllMocks();
});

const answer = (process: ScriptedProcess) =>
  process.answer(chatCapture.validAnswer);

/** A run that streamed a part of its answer, in a process of its own. */
async function startRun(stored: StoredRequest) {
  const owner = setupCoordinator({
    request: stored.request,
    realStorage: stored.storage,
    turns: [
      (process) =>
        process.events({
          type: "message_delta",
          messageId: "answer",
          text: PARTIAL_ANSWER,
        }),
    ],
  });
  await owner.create();
  await vi.waitFor(
    async () => {
      const types = (await stored.storedEvents()).map(({ type }) => type);
      expect(types).toContain("message_delta");
      expect(await leaseSeconds(stored)).toBeLessThanOrEqual(30);
    },
    { timeout: 10_000 },
  );
  return owner;
}

/** The next message of the chat, in a process that knows no other run. */
function nextMessage(
  stored: StoredRequest,
  changes: Partial<StoredRequest["request"]> = {},
  turn: (process: ScriptedProcess) => void = answer,
) {
  return setupCoordinator({
    request: { ...stored.request, executionId: randomUUID(), ...changes },
    realStorage: stored.storage,
    turns: [turn],
  });
}

/** The earlier turns in the first request to the provider. */
const sentHistory = ({ processes }: ReturnType<typeof nextMessage>) =>
  processes[0].context.execution.request.conversationHistory;

async function leaseSeconds({ userId }: StoredRequest) {
  const [row] = await database.query<{ seconds: number }>(
    "select extract(epoch from lease_expires_at - now())::float as seconds from public.ai_runtime_sessions where user_id = $1",
    [userId],
  );
  return row.seconds;
}

/** What the database shows when a dead process did not renew in time. */
const setLeaseEnd = ({ userId }: StoredRequest, fromNow: string) =>
  database.query(
    "update public.ai_runtime_sessions set lease_expires_at = now() + $2::interval where user_id = $1",
    [userId, fromNow],
  );

const readSession = ({ userId }: StoredRequest) =>
  database.query<Record<string, unknown>>(
    "select state_generation::int, state_bundle_checksum, provider_session_id, lease_token from public.ai_runtime_sessions where user_id = $1",
    [userId],
  );

const readThreadState = ({ userId }: StoredRequest) =>
  database.query(
    "select metadata -> 'agent_state' as state from public.content_entities where type = 'chatThread' and user_id = $1",
    [userId],
  );

/** The visible text of each message, with the run that it belongs to. */
const readConversation = async ({ userId, request }: StoredRequest) => {
  const rows = await database.query<{
    id: string;
    role: string;
    text: string;
  }>(
    `select id, role, content #>> '{parts,0,text}' as text
      from public.chat_thread_messages
      where user_id = $1 and visibility = 'conversation'
      order by created_at, sequence`,
    [userId],
  );
  return rows.map(({ id, role, text }) => ({
    run: id.includes(request.executionId) ? "first" : "next",
    role,
    text,
  }));
};

const question = {
  role: "user",
  text: (chatCapture.request.input as { text: string }).text,
};
const abandonedTurn = [
  { run: "first", ...question },
  { run: "first", role: "assistant", text: PARTIAL_ANSWER },
  { run: "first", role: "assistant", text: STOPPED },
];

describe("the next message after a killed runtime", () => {
  it("runs, and ends the abandoned run with its partial answer", async () => {
    const stored = await createStoredRequest(database);
    await startRun(stored);
    await setLeaseEnd(stored, "-1 second");
    const next = nextMessage(stored);
    await next.run();
    await expect(
      stored.storedExecution(next.request.executionId),
    ).resolves.toMatchObject({ status: "completed", error: null });
    await expect(stored.storedExecution()).resolves.toMatchObject({
      status: "interrupted",
      error: { code: "internal_error", message: STOPPED, retryable: false },
    });
    expect(await readConversation(stored)).toEqual([
      ...abandonedTurn,
      { run: "next", ...question },
      { run: "next", role: "assistant", text: expect.any(String) },
    ]);
    // The new provider session gets the earlier turns, with the partial answer.
    expect(sentHistory(next)).toEqual([
      question,
      { role: "assistant", text: PARTIAL_ANSWER },
      { role: "assistant", text: STOPPED },
    ]);
  });

  it("keeps the partial answer when the chat moves to another provider", async () => {
    const stored = await createStoredRequest(database);
    await startRun(stored);
    await setLeaseEnd(stored, "-1 second");
    await nextMessage(stored, { connectionId: await stored.connect() }).run();
    expect((await readConversation(stored)).slice(0, 3)).toEqual(abandonedTurn);
  });

  it("ends a run that its process never started", async () => {
    const stored = await createStoredRequest(database);
    const { storage, userId, request } = stored;
    const connection = await runRuntimeEffect(
      storage.getConnection(userId, request.connectionId),
    );
    const session = await runRuntimeEffect(
      storage.createSession({ userId, connection, request }),
    );
    await runRuntimeEffect(
      storage.createExecution({ request, connection, session }),
    );
    await expect(nextMessage(stored).run()).rejects.toThrow(BUSY);
    // Triggers would set the time of the last change to now.
    await database.query("set session_replication_role = replica", []);
    for (const table of ["ai_runtime_sessions", "ai_runtime_executions"])
      await database.query(
        `update public.${table} set updated_at = now() - interval '3 minutes' where user_id = $1`,
        [userId],
      );
    await database.query("set session_replication_role = origin", []);
    await nextMessage(stored).run();
    expect((await readConversation(stored)).slice(0, 2)).toEqual([
      abandonedTurn[0],
      abandonedTurn[2],
    ]);
    await expect(stored.storedExecution()).resolves.toMatchObject({
      status: "interrupted",
    });
  });

  it("completes a run that missed only its last status", async () => {
    const stored = await createStoredRequest(database);
    await startRun(stored);
    const { storage, userId, request } = stored;
    await runRuntimeEffect(
      storage.appendEvent({
        execution: await runRuntimeEffect(
          storage.getExecution(userId, request.executionId),
        ),
        payload: {
          type: "completed",
          result: {
            version: 1,
            executionId: request.executionId,
            status: "completed",
            output: { type: "text", text: "Whole answer" },
            citations: [],
            artifacts: [],
            stateChanges: {},
            committedStateGeneration: 1,
          },
        },
      }),
    );
    await setLeaseEnd(stored, "-1 second");
    await nextMessage(stored).run();
    await expect(stored.storedExecution()).resolves.toEqual({
      status: "completed",
      error: null,
    });
    expect(JSON.stringify(await readConversation(stored))).not.toContain(
      STOPPED,
    );
  });

  it("lets only one of two messages end the run and start", async () => {
    const stored = await createStoredRequest(database);
    await startRun(stored);
    await setLeaseEnd(stored, "-1 second");
    const messages = [nextMessage(stored), nextMessage(stored)];
    const results = await Promise.allSettled(messages.map((m) => m.run()));
    const refused = results.filter(({ status }) => status === "rejected");
    expect(refused).toMatchObject([{ reason: { message: BUSY } }]);
    const winner = messages[results.findIndex((r) => r.status === "fulfilled")];
    await expect(
      stored.storedExecution(winner.request.executionId),
    ).resolves.toMatchObject({ status: "completed" });
    expect((await readConversation(stored)).slice(0, 4)).toEqual([
      ...abandonedTurn,
      { run: "next", ...question },
    ]);
  });
});

describe("the owner of a run", () => {
  it.each([
    ["renews its lease", undefined],
    ["has the long lease of an earlier version", "25 minutes"],
  ])("keeps the session while it %s", async (_owner, leaseEnd) => {
    const stored = await createStoredRequest(database);
    const owner = await startRun(stored);
    if (leaseEnd) await setLeaseEnd(stored, leaseEnd);
    await expect(nextMessage(stored).run()).rejects.toThrow(BUSY);
    owner.processes[0].events({
      type: "message_reset",
      messageId: "answer",
    });
    answer(owner.processes[0]);
    await owner.settle();
    await expect(stored.storedExecution()).resolves.toEqual({
      status: "completed",
      error: null,
    });
    expect(JSON.stringify(await readConversation(stored))).not.toContain(
      STOPPED,
    );
  });

  it("keeps a lease that it did not renew while nobody needs the session", async () => {
    const stored = await createStoredRequest(database);
    const owner = await startRun(stored);
    await setLeaseEnd(stored, "-1 second");
    await vi.waitFor(
      async () => expect(await leaseSeconds(stored)).toBeGreaterThan(20),
      { timeout: 10_000 },
    );
    await expect(nextMessage(stored).run()).rejects.toThrow(BUSY);
    owner.processes[0].end(1);
    await owner.settle();
  });

  it.each([
    ["finishes its answer", answer],
    [
      "writes more text",
      (process: ScriptedProcess) =>
        process.events({
          type: "message_delta",
          messageId: "answer",
          text: " and a late part",
        }),
    ],
  ])(
    "changes nothing in the next run when it wakes up and %s",
    async (_late, write) => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const stored = await createStoredRequest(database);
      const owner = await startRun(stored);
      await setLeaseEnd(stored, "-1 second");
      const next = nextMessage(stored);
      await next.run();
      const read = async () => ({
        session: await readSession(stored),
        threadState: await readThreadState(stored),
        next: await stored.storedExecution(next.request.executionId),
        first: await stored.storedExecution(),
        // The first run may still complete the text of its own answer.
        conversation: (await readConversation(stored)).filter(
          ({ run, role, text }) =>
            run === "next" || role === "user" || text === STOPPED,
        ),
      });
      const before = await read();
      expect(before.session).toMatchObject([
        { state_generation: 1, lease_token: null },
      ]);
      const now = Date.now;
      vi.spyOn(Date, "now").mockImplementation(() => now() + 60_000);
      write(owner.processes[0]);
      await owner.settle();
      expect(await read()).toEqual(before);
    },
  );

  it("leaves the state of the chat to a next run that still works", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const stored = await createStoredRequest(database);
    const owner = await startRun(stored);
    await setLeaseEnd(stored, "-1 second");
    const next = nextMessage(stored, {}, () => undefined);
    await next.create();
    await vi.waitFor(() => expect(next.processes).toHaveLength(1), {
      timeout: 10_000,
    });
    const before = await readThreadState(stored);
    expect(before).toMatchObject([
      { state: { provider_runtime: { state_generation: 0 } } },
    ]);
    answer(owner.processes[0]);
    await owner.settle();
    expect(await readThreadState(stored)).toEqual(before);
    answer(next.processes[0]);
    await next.settle();
    await expect(
      stored.storedExecution(next.request.executionId),
    ).resolves.toEqual({ status: "completed", error: null });
    expect(await readThreadState(stored)).toMatchObject([
      {
        state: {
          last_idempotency_key: `provider-runtime:${next.request.executionId}:final`,
          provider_runtime: { state_generation: 1 },
        },
      },
    ]);
  });

  it("completes when the chat changes during the save of its state", async () => {
    let renamed = false;
    const stored = await createStoredRequest(database, {
      send: async (request) => {
        if (
          !renamed &&
          request.url.includes("/rpc/persist_ai_runtime_chat_state") &&
          (await request.clone().text()).includes(":final")
        ) {
          renamed = true;
          await database.query(
            `update public.content_entities set metadata = jsonb_set(
                jsonb_set(metadata, '{title}', '"New name"'), '{agent_state,revision}',
                to_jsonb((metadata #>> '{agent_state,revision}')::int + 1))
              where type = 'chatThread' and id = $1`,
            [stored.request.metadata?.memexThreadId],
          );
        }
        return database.answer(request);
      },
    });
    await nextMessage(stored).run();
    const [chat] = await database.query(
      "select metadata ->> 'title' as title, metadata #> '{agent_state,provider_runtime,state_generation}' as generation from public.content_entities where type = 'chatThread' and id = $1",
      [stored.request.metadata?.memexThreadId],
    );
    expect(chat).toEqual({ title: "New name", generation: 1 });
  });

  it("stops itself when it cannot renew, before another run may start", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    let connected = true;
    const stored = await createStoredRequest(database, {
      send: async (request) => {
        if (!connected && request.url.includes(RENEWAL)) {
          throw new TypeError("fetch failed");
        }
        return database.answer(request);
      },
    });
    const owner = await startRun(stored);
    connected = false;
    const now = Date.now;
    // More than the time to give up, and less than the lease.
    vi.spyOn(Date, "now").mockImplementation(() => now() + 15_000);
    await owner.settle();
    expect(owner.signals[0].aborted).toBe(true);
    expect(await stored.storedExecution()).toMatchObject({
      status: "failed",
      error: { message: STOPPED },
    });
    expect(await readConversation(stored)).toEqual(abandonedTurn);
  });
});

describe("a Stop of a run whose process is dead", () => {
  /** The process of the run sends nothing more, also not its renewals. */
  async function stopDeadRun(send = database.answer) {
    let isDead = false;
    const stored = await createStoredRequest(database, {
      send: (request) =>
        isDead ? new Promise<never>(() => undefined) : database.answer(request),
    });
    await startRun(stored);
    isDead = true;
    const { storage } = await createStoredRequest(database, { send });
    const living = { ...stored, storage };
    const { coordinator } = setupCoordinator({
      request: stored.request,
      realStorage: storage,
    });
    const { userId, executionId } = stored.request;
    await runRuntimeEffect(coordinator.cancel(userId, executionId));
    onTestFinished(() => runRuntimeEffect(coordinator.shutdown()));
    return living;
  }
  const stoppedTurn = abandonedTurn.slice(0, 2);

  it("lets the next message start as soon as the lease ends", async () => {
    const stored = await stopDeadRun();
    const next = nextMessage(stored);
    await next.create();
    await vi.waitFor(
      () => expect(next.log).toContain("storage.claimAbandonedExecution"),
      { timeout: 10_000 },
    );
    expect(next.processes).toEqual([]);
    expect(await readConversation(stored)).toEqual([
      stoppedTurn[0],
      { run: "next", ...question },
    ]);

    await setLeaseEnd(stored, "-1 second");
    await next.settle();
    await expect(
      stored.storedExecution(next.request.executionId),
    ).resolves.toEqual({ status: "completed", error: null });
    expect(await readConversation(stored)).toEqual([
      ...stoppedTurn,
      { run: "next", ...question },
      { run: "next", role: "assistant", text: expect.any(String) },
    ]);
    expect(sentHistory(next)).toEqual([
      question,
      { role: "assistant", text: PARTIAL_ANSWER },
    ]);
  });

  it("logs a failed save of the partial answer without its text", async () => {
    const logged = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    let isBroken = true;
    const stored = await stopDeadRun(async (request) => {
      if (isBroken && request.url.includes("persist_ai_runtime_chat_messages"))
        return Response.json(
          { message: "private database text", code: "XX000" },
          { status: 500 },
        );
      return database.answer(request);
    });
    await setLeaseEnd(stored, "-1 second");
    const message = "Stopped provider run could not be ended";
    await vi.waitFor(
      () =>
        expect(logged).toHaveBeenCalledWith(message, {
          sessionId: expect.any(String),
          errorType: "Error",
        }),
      { timeout: 10_000 },
    );
    isBroken = false;
    expect(inspect(logged.mock.calls, { depth: 5 })).not.toContain(
      "private database text",
    );
  });

  it("keeps the partial answer when no message follows", async () => {
    const stored = await stopDeadRun();
    await setLeaseEnd(stored, "-1 second");
    await vi.waitFor(
      async () => expect(await readConversation(stored)).toEqual(stoppedTurn),
      { timeout: 10_000 },
    );
    await expect(stored.storedExecution()).resolves.toMatchObject({
      status: "cancelled",
      error: { code: "cancelled" },
    });
    expect((await stored.storedEvents()).at(-1)?.type).toBe("error");
  });

  it("does not hold a next message that is stopped too", async () => {
    const stored = await stopDeadRun();
    const next = nextMessage(stored);
    const { id, userId } = await next.create();
    await vi.waitFor(
      () => expect(next.log).toContain("storage.claimAbandonedExecution"),
      { timeout: 10_000 },
    );
    await runRuntimeEffect(next.coordinator.cancel(userId, id));
    await next.settle();
    expect(next.processes).toEqual([]);
    await expect(stored.storedExecution(id)).resolves.toMatchObject({
      status: "cancelled",
    });
  });
});
