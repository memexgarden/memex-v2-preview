import { createClient } from "@supabase/supabase-js";
import { Cause, Effect, Exit } from "effect";
import { describe, expect, it, onTestFinished } from "vitest";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import { createTestBackend, type TestBackend } from "../tests/api";

interface RequestGate {
  ready: PromiseWithResolvers<AbortSignal | null | undefined>;
  release: PromiseWithResolvers<void>;
}

function createGatedProfileStorage({
  backend,
  key,
  accessToken,
  heldCalls = [],
  unauthorizedCalls = [],
}: {
  backend: TestBackend;
  key: string;
  accessToken?: string;
  heldCalls?: number[];
  unauthorizedCalls?: number[];
}) {
  const held = new Set(heldCalls);
  const unauthorized = new Set(unauthorizedCalls);
  const gates = new Map<number, RequestGate>();
  for (const index of held) {
    gates.set(index, {
      ready: Promise.withResolvers<AbortSignal | null | undefined>(),
      release: Promise.withResolvers<void>(),
    });
  }
  const reads: string[] = [];
  const request = withMemexApiRequests(fetch, [backend.stack.baseUrl]);
  const client = createClient<CommonDatabase>(backend.stack.baseUrl, key, {
    ...(accessToken
      ? {
          accessToken: async () => accessToken,
        }
      : {}),
    global: {
      fetch: async (input, init) => {
        const index = reads.length;
        reads.push(String(input));
        let nextInit = init;
        if (unauthorized.has(index)) {
          const headers = new Headers(init?.headers);
          headers.set("authorization", "Bearer invalid-token");
          nextInit = { ...init, headers };
        }
        const gate = gates.get(index);
        if (!gate) return request(input, nextInit);
        // Hold the real response after PostgREST answers so the test can order completion.
        const response = await request(input, { ...nextInit, signal: null });
        gate.ready.resolve(init?.signal);
        await gate.release.promise;
        return response;
      },
    },
  });
  onTestFinished(() => {
    for (const gate of gates.values()) {
      gate.release.resolve();
    }
  });
  return {
    storage: client,
    reads,
    gate(index: number) {
      const entry = gates.get(index);
      if (!entry) throw new Error(`Missing gate for call ${index}`);
      return entry;
    },
  };
}

describe("UsersStorage profile read cache lifetime", () => {
  it("keeps the replacement after an invalidated read finds no profile", async () => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    const account = await backend.createUser({ initialize: false });
    const initialRows = await backend.db.query(
      "select id from public.user_profiles where id = $1",
      [account.id],
    );
    expect(initialRows.rows).toHaveLength(0);

    const gated = createGatedProfileStorage({
      backend,
      key: backend.stack.serviceRoleKey,
      heldCalls: [0],
    });
    const users = new UsersStorage({ storage: gated.storage });
    const old = users.getUser(account.id);
    await gated.gate(0).ready.promise;

    const initialized = await backend.callFunction("initialize-user", {
      as: account,
      body: { userId: account.id },
    });
    expect(initialized.status).toBe(200);
    const createdRows = await backend.db.query(
      "select id from public.user_profiles where id = $1",
      [account.id],
    );
    expect(createdRows.rows).toEqual([{ id: account.id }]);

    users.clearUserCache(account.id);
    const replacement = users.getUser(account.id);
    const current = await replacement;
    gated.gate(0).release.resolve();

    await expect(old).resolves.toBeNull();
    expect(current?.id).toBe(account.id);
    expect(current?.email).toBe(account.email);
    expect(await users.getUser(account.id)).toBe(current);
    expect(gated.reads).toHaveLength(2);
  });

  it("keeps the replacement after an invalidated read fails", async () => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    const user = await backend.createUser();
    const gated = createGatedProfileStorage({
      backend,
      key: backend.stack.publishableKey,
      accessToken: user.accessToken,
      heldCalls: [0, 1],
      unauthorizedCalls: [0],
    });
    const users = new UsersStorage({ storage: gated.storage });

    const old = users.getUser(user.id);
    await gated.gate(0).ready.promise;
    users.clearUserCache(user.id);
    const replacement = users.getUser(user.id);
    await gated.gate(1).ready.promise;

    gated.gate(0).release.resolve();
    await expect(old).rejects.toThrow("Failed to get user:");
    gated.gate(1).release.resolve();

    const current = await replacement;
    expect(current?.id).toBe(user.id);
    expect(current?.email).toBe(user.email);
    expect(await users.getUser(user.id)).toBe(current);
    expect(gated.reads).toHaveLength(2);
  });

  it("releases an interrupted subscriber while Effect and Promise callers receive the same read", async () => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    const user = await backend.createUser();
    const gated = createGatedProfileStorage({
      backend,
      key: backend.stack.publishableKey,
      accessToken: user.accessToken,
      heldCalls: [0],
    });
    const users = new UsersStorage({ storage: gated.storage });
    const work = users.getUserEffect(user.id);
    expect(gated.reads).toHaveLength(0);

    const controller = new AbortController();
    const leaving = Effect.runPromiseExit(work, { signal: controller.signal });
    const driverSignal = await gated.gate(0).ready.promise;
    const staying = Effect.runPromise(work);
    const legacy = users.getUser(user.id);

    controller.abort();
    const exit = await leaving;
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
      true,
    );
    expect(driverSignal?.aborted).not.toBe(true);

    gated.gate(0).release.resolve();
    const current = await staying;
    expect(await legacy).toBe(current);
    expect(current?.id).toBe(user.id);
    expect(current?.email).toBe(user.email);
    expect(await Effect.runPromise(work)).toBe(current);
    expect(await users.getUser(user.id)).toBe(current);
    expect(gated.reads).toHaveLength(1);
  });

  it("shares a failure with both interfaces and lets the next Effect try again", async () => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    const user = await backend.createUser();
    const gated = createGatedProfileStorage({
      backend,
      key: backend.stack.publishableKey,
      accessToken: user.accessToken,
      heldCalls: [0],
      unauthorizedCalls: [0],
    });
    const users = new UsersStorage({ storage: gated.storage });
    const work = users.getUserEffect(user.id);

    const first = Effect.runPromise(work);
    await gated.gate(0).ready.promise;
    const second = Effect.runPromise(work);
    const legacy = users.getUser(user.id);
    gated.gate(0).release.resolve();

    const errors = await Promise.all(
      [first, second, legacy].map((read) =>
        read.then(
          () => null,
          (error: unknown) => error,
        ),
      ),
    );
    expect(errors[0]).toBeInstanceOf(Error);
    expect((errors[0] as Error).message).toContain("Failed to get user:");
    expect(errors[1]).toBe(errors[0]);
    expect(errors[2]).toBe(errors[0]);

    const recovered = await Effect.runPromise(work);
    expect(recovered?.id).toBe(user.id);
    expect(recovered?.email).toBe(user.email);
    expect(gated.reads).toHaveLength(2);
  });

  it("does not publish a stale Effect result after invalidation", async () => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    const user = await backend.createUser();
    const gated = createGatedProfileStorage({
      backend,
      key: backend.stack.serviceRoleKey,
      heldCalls: [0],
    });
    const users = new UsersStorage({ storage: gated.storage });
    const read = users.getUserEffect(user.id);

    const old = Effect.runPromise(read);
    await gated.gate(0).ready.promise;
    await backend.db.query(
      "update public.user_profiles set beta_channel = true where id = $1",
      [user.id],
    );
    users.clearUserCache(user.id);

    const current = await users.getUser(user.id);
    gated.gate(0).release.resolve();
    const stale = await old;

    expect(stale?.betaChannel).toBe(false);
    expect(current?.betaChannel).toBe(true);
    expect(await Effect.runPromise(read)).toBe(current);
    expect(gated.reads).toHaveLength(2);
  });

  it("keeps different accounts separate across a full clear", async () => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    const alice = await backend.createUser();
    const bob = await backend.createUser();
    const gated = createGatedProfileStorage({
      backend,
      key: backend.stack.serviceRoleKey,
      heldCalls: [0],
    });
    const users = new UsersStorage({ storage: gated.storage });

    const previousAlice = users.getUser(alice.id);
    await gated.gate(0).ready.promise;
    await backend.db.query(
      "update public.user_profiles set beta_channel = true where id = $1",
      [alice.id],
    );
    users.clearUserCache();

    const [currentAlice, currentBob] = await Promise.all([
      users.getUser(alice.id),
      users.getUser(bob.id),
    ]);
    gated.gate(0).release.resolve();

    expect((await previousAlice)?.betaChannel).toBe(false);
    expect(currentAlice?.id).toBe(alice.id);
    expect(currentAlice?.email).toBe(alice.email);
    expect(currentAlice?.betaChannel).toBe(true);
    expect(currentBob?.id).toBe(bob.id);
    expect(currentBob?.email).toBe(bob.email);
    expect(await users.getUser(alice.id)).toBe(currentAlice);
    expect(await users.getUser(bob.id)).toBe(currentBob);
    expect(gated.reads).toHaveLength(3);
  });
});
