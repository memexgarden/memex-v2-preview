import { Cause, Effect, Exit } from "effect";
import { describe, expect, it } from "vitest";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import { createUsersDatabase } from "./test-users-database";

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
    const { storage, calls } = createUsersDatabase(() => ({ data: { id } }));
    const users = new UsersStorage({ storage });
    const work = users.getUserEffect(id);
    expect(calls).toHaveLength(0);
    const controller = new AbortController();
    const leaving = Effect.runPromiseExit(work, { signal: controller.signal });
    const staying = users.getUser(id);
    controller.abort();
    const exit = await leaving;
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
      true,
    );
    const current = await staying;
    expect(current).not.toBeNull();
    expect(await Effect.runPromise(work)).toBe(current);
    expect(calls).toHaveLength(1);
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
