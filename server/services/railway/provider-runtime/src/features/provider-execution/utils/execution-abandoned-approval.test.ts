import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import { endAbandonedExecution } from "./abandoned-execution";
import { setupCoordinator } from "./test-execution-coordinator-scenario";
import { chatCapture, refuseWrites } from "./test-stored-execution";

let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);
afterAll(() => database?.close());

const expireLease = (userId: string) =>
  database.query(
    "update public.ai_runtime_sessions set lease_expires_at = now() - interval '1 second' where user_id = $1",
    [userId],
  );

async function waitingRun() {
  const run = await setupCoordinator(database);
  const process = await run.start();
  const requestApproval = async (id: number) => {
    const start = run.live.length;
    process.requestApproval(id);
    const event = await vi.waitUntil(
      () =>
        run.live
          .slice(start)
          .find((item) => item.type === "approval_requested"),
      { timeout: 10_000 },
    );
    return event.approval.id;
  };
  const approvals = () =>
    database.query<{ id: string; status: string }>(
      `select id, status, decision, decided_at from public.ai_runtime_approvals
       where user_id = $1 and execution_id = $2 order by created_at`,
      [run.userId, run.request.executionId],
    );
  return { ...run, process, requestApproval, approvals };
}

it("cancels only open requests when the next message recovers a dead run", async () => {
  const other = await waitingRun();
  await other.requestApproval(1);
  const untouched = await other.approvals();
  expect(untouched).toMatchObject([{ status: "pending" }]);

  const run = await waitingRun();
  const { userId, request, process } = run;
  const approvalId = await run.requestApproval(1);
  await runRuntimeEffect(
    run.coordinator.approve(userId, request.executionId, {
      approvalId,
      decision: "rejected",
      decidedByUserId: userId,
      decidedAt: new Date().toISOString(),
    }),
  );
  const partial = chatCapture.validAnswer.slice(0, 20);
  process.delta(partial);
  const pending = await run.requestApproval(2);
  const [decided, open] = await run.approvals();
  expect(decided).toMatchObject({ id: approvalId, status: "rejected" });
  expect(open).toMatchObject({ id: pending, status: "pending" });
  expect((await run.storedExecution()).status).toBe("waiting_for_approval");

  await expireLease(userId);
  const next = await setupCoordinator(database, {
    stored: { ...run, request: run.nextRequest() },
    turns: [(provider) => provider.answer(chatCapture.validAnswer)],
  });
  await next.run();
  expect((await run.storedExecution()).status).toBe("interrupted");
  expect((await run.storedExecution(next.request.executionId)).status).toBe(
    "completed",
  );
  expect(await run.storedMessages()).toContainEqual(
    expect.objectContaining({
      role: "assistant",
      content: expect.objectContaining({
        parts: [{ type: "text", text: partial }],
      }),
    }),
  );
  expect(process.decisions).toEqual(["decline"]);
  expect(await other.approvals()).toEqual(untouched);
  expect(await run.approvals()).toEqual([
    decided,
    {
      id: pending,
      status: "cancelled",
      decision: null,
      decided_at: expect.anything(),
    },
  ]);
}, 30_000);

it("keeps the lease and retries a failed cancellation without duplicating the chat", async () => {
  const run = await waitingRun();
  await run.requestApproval(1);
  const [{ id: sessionId }] = await run.storedSessions();
  const target = { sessionId, userId: run.userId };
  const recovery = await setupCoordinator(database, {
    stored: run,
    send: refuseWrites(database, { target: "ai_runtime_approvals", times: 1 }),
  });
  const recover = () =>
    runRuntimeEffect(endAbandonedExecution(recovery.storage, target));

  expect(await recover()).toBe(false);
  await expireLease(run.userId);
  await expect(recover()).rejects.toThrow("refused");
  expect((await run.storedExecution()).status).toBe("waiting_for_approval");
  expect(await run.approvals()).toMatchObject([{ status: "pending" }]);
  expect(await run.storedLeases()).toEqual([{ lease: expect.any(String) }]);
  const messages = await run.storedMessages();
  expect(messages.map(({ role }) => role)).toEqual(["user", "assistant"]);

  await expireLease(run.userId);
  expect(await recover()).toBe(true);
  expect(await run.storedMessages()).toEqual(messages);
  expect(await run.approvals()).toMatchObject([{ status: "cancelled" }]);
  expect((await run.storedExecution()).status).toBe("interrupted");
  expect(await run.storedLeases()).toEqual([{ lease: null }]);
}, 30_000);
