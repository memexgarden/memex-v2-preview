import { Effect, Fiber } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import { AuthExtensionSessionLinkStorage } from "./auth-extension-session-link-storage";

function setup({ locks }: { locks: LockManager | undefined }) {
  const values = new Map<string, unknown>();
  return new AuthExtensionSessionLinkStorage({
    locks,
    storage: {
      get: async (key: string) => ({ [key]: values.get(key) }),
      set: async (items: Record<string, unknown>) =>
        Object.entries(items).forEach((item) => values.set(...item)),
    } as never,
  });
}

const heldLocks = async () => (await navigator.locks.query()).held;
const expectFreeLock = () =>
  vi.waitFor(async () => expect(await heldLocks()).toEqual([]));

/** Work that waits until the test lets it go. */
function waitingWork(storage: AuthExtensionSessionLinkStorage) {
  let finish!: () => void;
  const answer = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const onStart = vi.fn();
  const work = Effect.gen(function* () {
    onStart();
    yield* Effect.promise(() => answer);
    yield* Effect.promise(() => storage.setLinkedSessionId("session-1"));
  });
  return { work, onStart, finish };
}

afterEach(() => {
  vi.restoreAllMocks();
});

it("frees the lock after a success and after an error", async () => {
  const storage = setup({ locks: navigator.locks });

  await expect(
    Effect.runPromise(storage.runInOneTab(Effect.succeed("linked"))),
  ).resolves.toBe("linked");
  await expectFreeLock();

  await expect(
    Effect.runPromise(storage.runInOneTab(Effect.fail(new Error("offline")))),
  ).rejects.toThrow("offline");
  await expectFreeLock();
});

it.each([
  { page: "with locks", locks: navigator.locks },
  { page: "without HTTPS", locks: undefined },
])("records a started link after a stop on a page $page", async ({ locks }) => {
  const storage = setup({ locks });
  const { work, onStart, finish } = waitingWork(storage);
  const run = Effect.runFork(storage.runInOneTab(work));
  await vi.waitFor(() => expect(onStart).toHaveBeenCalled());
  expect(await heldLocks()).toHaveLength(locks ? 1 : 0);

  const stopped = Effect.runPromise(Fiber.interrupt(run));
  finish();
  await stopped;

  expect(await storage.getLinkedSessionId()).toBe("session-1");
  await expectFreeLock();
});

it("fails without the work when another tab keeps the lock too long", async () => {
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  vi.spyOn(AbortSignal, "timeout").mockImplementation(() => timeout(20));
  const first = setup({ locks: navigator.locks });
  const { work, onStart, finish } = waitingWork(first);
  const running = Effect.runPromise(first.runInOneTab(work));
  await vi.waitFor(() => expect(onStart).toHaveBeenCalled());
  const late = vi.fn();

  await expect(
    Effect.runPromise(
      setup({ locks: navigator.locks }).runInOneTab(Effect.sync(late)),
    ),
  ).rejects.toMatchObject({ name: "TimeoutError" });

  expect(late).not.toHaveBeenCalled();
  finish();
  await running;
  await expectFreeLock();
});
