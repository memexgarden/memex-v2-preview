import { Cause, Effect, Exit } from "effect";
import { describe, expect, it } from "vitest";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import {
  createUsersDatabase,
  type DatabaseAnswer,
} from "./test-users-database";

describe("UsersStorage cache lifetime", () => {
  for (const outcome of ["missing", "failed"]) {
    it(`keeps the replacement after an invalidated read is ${outcome}`, async () => {
      const id = crypto.randomUUID();
      let first = true;
      const { storage } = createUsersDatabase(() => {
        if (!first) return { data: { id } };
        first = false;
        if (outcome === "failed") throw new Error();
        return { data: null };
      });
      const users = new UsersStorage({ storage });
      const old = users.getUser(id);
      users.clearUserCache(id);
      const replacement = users.getUser(id);

      if (outcome === "missing") await expect(old).resolves.toBeNull();
      else await expect(old).rejects.toThrow();
      const current = await replacement;
      expect(current).not.toBeNull();
      expect(await users.getUser(id)).toBe(current);
    });
  }

  it("releases an interrupted subscriber while another receives the same read", async () => {
    const id = crypto.randomUUID();
    const pending = Promise.withResolvers<DatabaseAnswer>();
    const started = Promise.withResolvers<void>();
    const { storage, calls } = createUsersDatabase(() => {
      started.resolve();
      return pending.promise;
    });
    const users = new UsersStorage({ storage });
    const work = users.getUserEffect(id);
    expect(calls).toHaveLength(0);
    const controller = new AbortController();
    const leaving = Effect.runPromiseExit(work, { signal: controller.signal });
    await started.promise;
    const staying = Effect.runPromise(work);
    const legacy = users.getUser(id);
    controller.abort();
    const exit = await leaving;
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
      true,
    );
    pending.resolve({ data: { id } });
    const current = await staying;
    expect(await legacy).toBe(current);
    expect(current).not.toBeNull();
    expect(await Effect.runPromise(work)).toBe(current);
    expect(calls).toHaveLength(1);
  });

  it("shares a failure with both interfaces and lets the next Effect try again", async () => {
    const id = crypto.randomUUID();
    const failure = new Error();
    let failed = false;
    const { storage, calls } = createUsersDatabase(() => {
      if (failed) return { data: { id } };
      failed = true;
      throw failure;
    });
    const users = new UsersStorage({ storage });
    const work = users.getUserEffect(id);
    const first = Effect.runPromise(work);
    const second = Effect.runPromise(work);
    const legacy = users.getUser(id);
    await Promise.all(
      [first, second, legacy].map((read) => expect(read).rejects.toBe(failure)),
    );
    expect((await Effect.runPromise(work))?.id).toBe(id);
    expect(calls).toHaveLength(2);
  });

  it("does not publish a stale Effect result after invalidation", async () => {
    const id = crypto.randomUUID();
    const { storage } = createUsersDatabase(() => ({ data: { id } }));
    const users = new UsersStorage({ storage });
    const read = users.getUserEffect(id);
    const old = Effect.runPromise(read);
    users.clearUserCache(id);
    const current = users.getUser(id);
    expect(await old).not.toBe(await current);
    expect(await Effect.runPromise(read)).toBe(await current);
  });

  it("refuses a different account and allows the next read", async () => {
    const id = crypto.randomUUID();
    let returnedId = crypto.randomUUID();
    const { storage } = createUsersDatabase(() => ({
      data: { id: returnedId },
    }));
    const users = new UsersStorage({ storage });

    await expect(users.getUser(id)).rejects.toThrow();
    returnedId = id;
    expect((await users.getUser(id))?.id).toBe(id);
  });

  it("keeps different accounts separate across a full clear", async () => {
    const a = crypto.randomUUID();
    const b = crypto.randomUUID();
    const { storage } = createUsersDatabase(({ steps }) => ({
      data: { id: steps.find(([step]) => step === "eq")?.[2] },
    }));
    const users = new UsersStorage({ storage });
    const previous = users.getUser(a);
    users.clearUserCache();
    const [current, other] = await Promise.all([
      users.getUser(a),
      users.getUser(b),
    ]);
    expect(current).not.toBe(await previous);
    expect(current?.id).toBe(a);
    expect(other?.id).toBe(b);
    expect(await users.getUser(a)).toBe(current);
  });
});
