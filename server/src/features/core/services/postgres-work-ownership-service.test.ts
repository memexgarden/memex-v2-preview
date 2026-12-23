import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import {
  PostgresWorkOwnershipService,
  type WorkOwnershipClient,
} from "./postgres-work-ownership-service";

/** Advisory locks of one database that several sessions share. */
class FakeLockDatabase {
  readonly sessions = new Set<Map<string, "shared" | "exclusive">>();

  createClient(): WorkOwnershipClient {
    const locks = new Map<string, "shared" | "exclusive">();
    return {
      on: () => undefined,
      connect: async () => this.sessions.add(locks),
      end: async () => {
        this.sessions.delete(locks);
      },
      query: async (sql, values) => {
        const key = String(values?.[0]);
        if (sql.includes("unlock")) {
          locks.delete(key);
          return { rows: [] };
        }
        const mode = sql.includes("shared") ? "shared" : "exclusive";
        const conflict = [...this.sessions].some((other) => {
          const heldMode = other === locks ? undefined : other.get(key);
          return (
            heldMode !== undefined &&
            (mode === "exclusive" || heldMode === "exclusive")
          );
        });
        if (!conflict) locks.set(key, mode);
        return { rows: [{ acquired: !conflict }] };
      },
    };
  }
}

function setUp() {
  const database = new FakeLockDatabase();
  const errors: unknown[] = [];
  const createProcess = () =>
    new PostgresWorkOwnershipService({
      createClient: async () => database.createClient(),
      onError: (error) => errors.push(error),
      idleCloseMs: 0,
    });
  return { createProcess, errors };
}

function deferred() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("PostgresWorkOwnershipService", () => {
  it("lets recovery skip work that is live in either process", async () => {
    const { createProcess } = setUp();
    const functions = createProcess();
    const workers = createProcess();
    const gate = deferred();
    const live = Effect.runPromise(
      functions.hold(
        "request",
        Effect.promise(() => gate.promise),
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 5));

    const resume = (owner: PostgresWorkOwnershipService) =>
      Effect.runPromise(owner.runIfFree("request", Effect.succeed("resumed")));
    expect(await resume(workers)).toEqual({ acquired: false });
    expect(await resume(functions)).toEqual({ acquired: false });

    gate.resolve();
    await live;
    expect(await resume(workers)).toEqual({
      acquired: true,
      result: "resumed",
    });
  });

  it("frees the key after a failed resume", async () => {
    const { createProcess } = setUp();
    const owner = createProcess();
    await expect(
      Effect.runPromise(owner.runIfFree("request", Effect.fail("broken"))),
    ).rejects.toThrow("broken");
    expect(
      await Effect.runPromise(owner.runIfFree("request", Effect.succeed(1))),
    ).toEqual({ acquired: true, result: 1 });
  });

  it("does the user's work and reports the error without a database", async () => {
    const errors: unknown[] = [];
    const owner = new PostgresWorkOwnershipService({
      createClient: async () => {
        throw new Error("no database");
      },
      onError: (error) => errors.push(error),
    });
    expect(
      await Effect.runPromise(owner.hold("request", Effect.succeed("saved"))),
    ).toBe("saved");
    expect(errors).toHaveLength(1);
  });
});
