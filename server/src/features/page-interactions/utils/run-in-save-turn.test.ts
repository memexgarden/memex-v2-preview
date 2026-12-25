import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import {
  PostgresWorkOwnershipService,
  type WorkOwnershipClient,
} from "../../core/services/postgres-work-ownership-service";
import { requireSaveTurns, runInSaveTurn } from "./run-in-save-turn";
import type { SaveContentItemInput } from "./save-content-entity-shared";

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
  const services = {
    workOwnership,
    backendSentry: {
      captureException: (error: unknown) => void reports.push(error),
    } as never,
  };
  const save = (work: Effect.Effect<string, unknown>) =>
    runBoundaryEffect(
      runInSaveTurn({ entityData: CHAT, userId: "user", services, work }),
    );
  const check = (payload: SaveContentItemInput) =>
    runBoundaryEffect(requireSaveTurns(payload, services));
  return { reports, save, check };
}

const freeLock = async () => ({ rows: [{ acquired: true }] });

const UNAVAILABLE = {
  httpStatus: 503,
  message: "Saving is temporarily unavailable. Please try again.",
};

it("refuses a save whose lock cannot be taken, and stores the repeated save", async () => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  const failure = new Error("The database refused the lock session");
  let isDown = true;
  const { reports, save } = createServer(async () => {
    if (isDown) throw failure;
    return freeLock();
  });
  const saved: string[] = [];
  const copy = Effect.sync(() => `${saved.push("copy")}`);

  const refused = expect(save(copy)).rejects.toMatchObject(UNAVAILABLE);
  await vi.advanceTimersByTimeAsync(5_000);
  await refused;

  expect(saved).toEqual([]);
  expect(reports).toEqual([expect.objectContaining({ cause: failure })]);
  isDown = false;
  await save(copy);
  expect(saved).toEqual(["copy"]);
});

it("takes the turn after a short failure of the lock", async () => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  const query = vi
    .fn(freeLock)
    .mockRejectedValueOnce(new Error("Connection lost"));
  const { reports, save } = createServer(query);

  const saving = save(Effect.succeed("saved"));
  await vi.advanceTimersByTimeAsync(5_000);

  await expect(saving).resolves.toBe("saved");
  expect(reports).toEqual([]);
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

it("refuses a save after a limited wait when another save keeps the turn", async () => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  const { reports, save } = createServer(async () => ({
    rows: [{ acquired: false }],
  }));
  const saved: string[] = [];

  const refused = expect(
    save(Effect.sync(() => `${saved.push("copy")}`)),
  ).rejects.toMatchObject(UNAVAILABLE);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(reports).toEqual([]);
  await vi.advanceTimersByTimeAsync(10_000);
  await refused;

  expect(saved).toEqual([]);
  expect(reports).toEqual([expect.objectContaining(UNAVAILABLE)]);
});

const PAGE = { url: "https://example.com/bread" };

it.each<[string, SaveContentItemInput]>([
  ["an image", { data: { type: "image", description: "Bread" } }],
  ["a link to an image", { data: { url: `${PAGE.url}.PNG?utm_source=a` } }],
  ["a PDF", { data: { type: "pdf", external_id: "fingerprint" } }],
  ["a link to a PDF", { data: { url: `${PAGE.url}.pdf` } }],
  ["a selector", { data: { type: "selector" } }],
  ["a note", { data: { type: "annotation" } }],
])("accepts %s without a lock", async (_name, payload) => {
  const query = vi.fn(freeLock);
  const { check } = createServer(query);

  await check(payload);

  expect(query).not.toHaveBeenCalled();
});

it.each<[string, SaveContentItemInput]>([
  ["a page", { data: PAGE }],
  [
    "an image with a new page",
    {
      data: { type: "image" },
      unsavedReferences: [
        { clientReferenceId: "page", entity: { type: "web", ...PAGE } },
      ],
    },
  ],
])("does not accept %s while the lock is down", async (_name, payload) => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  const { check } = createServer(async () => {
    throw new Error("The database refused the lock session");
  });

  const refused = expect(check(payload)).rejects.toMatchObject(UNAVAILABLE);
  await vi.advanceTimersByTimeAsync(5_000);
  await refused;
});
