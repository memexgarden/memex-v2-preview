import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import {
  PostgresWorkOwnershipService,
  type WorkOwnershipClient,
} from "../../core/services/postgres-work-ownership-service";
import { runInSaveTurn } from "./run-in-save-turn";

const CHAT = { type: "chatgpt", external_id: "chat-1" } as const;

/** One server process. The database answers each lock request with `query`. */
function createServer(query: WorkOwnershipClient["query"]) {
  const reports: unknown[] = [];
  const workOwnership = new PostgresWorkOwnershipService({
    createClient: async () => ({
      connect: async () => undefined,
      query,
      end: async () => undefined,
      on: () => undefined,
    }),
    onError: () => undefined,
    idleCloseMs: 0,
  });
  const save = (work: Effect.Effect<string, unknown>) =>
    runBoundaryEffect(
      runInSaveTurn({
        entityData: CHAT,
        userId: "user",
        services: {
          workOwnership,
          backendSentry: {
            captureException: (error: unknown) => void reports.push(error),
          } as never,
        },
        work,
      }),
    );
  return { reports, save };
}

const freeLock = async () => ({ rows: [{ acquired: true }] });

it("saves without a turn when the lock cannot be taken", async () => {
  const failure = new Error("The database refused the lock session");
  const { reports, save } = createServer(async () => {
    throw failure;
  });
  let runs = 0;

  await expect(save(Effect.sync(() => `run ${++runs}`))).resolves.toBe("run 1");

  expect(reports).toEqual([failure]);
});

it("does not repeat a failed save, and frees its turn", async () => {
  const { reports, save } = createServer(freeLock);
  const failure = new Error("The row could not be stored");
  let runs = 0;
  const failing = Effect.suspend(() => {
    runs += 1;
    return Effect.fail(failure);
  });

  await expect(save(failing)).rejects.toBe(failure);

  expect(runs).toBe(1);
  expect(reports).toEqual([]);
  await expect(save(Effect.succeed("next"))).resolves.toBe("next");
});

it("saves after a limited wait when another save keeps the turn", async () => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  const { save } = createServer(async () => ({ rows: [{ acquired: false }] }));
  const saved: string[] = [];

  const saving = save(Effect.sync(() => `${saved.push("copy")}`));
  await vi.advanceTimersByTimeAsync(10_000);
  expect(saved).toEqual([]);
  await vi.advanceTimersByTimeAsync(10_000);
  await saving;

  expect(saved).toEqual(["copy"]);
});
