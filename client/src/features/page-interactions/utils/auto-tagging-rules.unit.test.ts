import { getEventListeners } from "node:events";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import { PageInteractionsStorage } from "@app/common/features/page-interactions/storage/page-interactions-storage";
import {
  enqueueAutoTaggingBackfill,
  getAutoTaggingBackfillEstimate,
  getAutoTaggingRules,
  listAutoTaggingBackfillQueue,
} from "./auto-tagging-rules";
import { bindOperation } from "./bind-operation";
import type { OperationContext } from "./operation-context";

/** A backend that never answers, so only an abort can end a wait. */
function setupOperations() {
  const run = new AbortController();
  const caller = new AbortController();
  const callFunction = vi.fn(
    (_name: string, _params: unknown, _options?: { signal?: AbortSignal }) =>
      new Promise<never>(() => {}),
  );
  const query = vi.fn<typeof fetch>(() => new Promise(() => {}));
  const context = {
    deps: {
      services: {
        auth: {
          getCurrentUser: async () => ({ uid: "user-1" }),
          getCurrentSession: async () => ({ accessToken: "token-1" }),
        },
        cloudFunctions: { callFunction },
      },
      storage: {
        pageInteractions: new PageInteractionsStorage({
          storage: createClient<CommonDatabase>(
            "http://127.0.0.1:54321",
            "key",
            {
              auth: { persistSession: false, autoRefreshToken: false },
              global: { fetch: query },
            },
          ),
        }),
      },
    },
    getRunSignal: () => run.signal,
    events: { emitDetached: () => {} },
  } as unknown as OperationContext;
  const receiver = { rpcContext: { signal: caller.signal } };
  return { run, caller, callFunction, query, context, receiver };
}

const library = { target: { type: "library" as const } };

describe("auto-tagging reads", () => {
  it.each(["caller", "run"] as const)(
    "releases a rule read when the %s signal stops, also when the database does not answer",
    async (owner) => {
      const setup = setupOperations();
      const read = bindOperation(setup.context, getAutoTaggingRules).call(
        setup.receiver,
      );
      await vi.waitFor(() => expect(setup.query).toHaveBeenCalledOnce());
      const signal = setup.query.mock.calls[0][1]?.signal;
      expect(signal?.aborted).toBe(false);
      setup[owner].abort();
      await expect(read).rejects.toMatchObject({ name: "AbortError" });
      expect(signal?.aborted).toBe(true);
      expect(getEventListeners(setup.run.signal, "abort")).toHaveLength(0);
      expect(getEventListeners(setup.caller.signal, "abort")).toHaveLength(0);
    },
  );

  it("returns the account's rules and preserves a database error", async () => {
    const { query, context, receiver } = setupOperations();
    const read = bindOperation(context, getAutoTaggingRules);
    const rule = {
      id: "rule-1",
      user_id: "user-1",
      tag_id: "tag-1",
      enabled: true,
      created_at: 1,
      updated_at: 1,
    };
    const error = { message: "Rule read denied", code: "42501" };
    query
      .mockResolvedValueOnce(Response.json([rule]))
      .mockResolvedValueOnce(Response.json(error, { status: 403 }));
    await expect(read.call(receiver)).resolves.toMatchObject([rule]);
    await expect(read.call(receiver)).rejects.toMatchObject(error);
  });

  it("starts no rule request when the caller stops during the user ID read", async () => {
    const setup = setupOperations();
    const { auth } = setup.context.deps.services;
    const readUser = auth.getCurrentUser;
    vi.spyOn(auth, "getCurrentUser").mockImplementation(async () => {
      const user = await readUser();
      setup.caller.abort();
      return user;
    });
    const read = bindOperation(setup.context, getAutoTaggingRules).call(
      setup.receiver,
    );
    await expect(read).rejects.toMatchObject({ name: "AbortError" });
    // The database client sends its request some microtasks after the call.
    await new Promise((resolve) => setTimeout(resolve));
    expect(setup.query).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "get-auto-tagging-backfill-estimate",
      operation: (ctx: OperationContext): Promise<unknown> =>
        getAutoTaggingBackfillEstimate(ctx, library),
    },
    {
      name: "list-auto-tagging-backfill-queue",
      operation: (ctx: OperationContext): Promise<unknown> =>
        listAutoTaggingBackfillQueue(ctx),
    },
  ])("stops the $name request with its caller", async ({ name, operation }) => {
    const { callFunction, caller, context, receiver } = setupOperations();
    const read = bindOperation(context, operation).call(receiver);
    await vi.waitFor(() => expect(callFunction).toHaveBeenCalledOnce());
    expect(callFunction.mock.calls[0][0]).toBe(name);
    const signal = callFunction.mock.calls[0][2]?.signal;
    expect(signal?.aborted).toBe(false);
    caller.abort();
    await expect(read).rejects.toMatchObject({ name: "AbortError" });
    expect(signal?.aborted).toBe(true);
  });

  it("gives an accepted backfill no signal", async () => {
    const { callFunction, context, receiver } = setupOperations();
    void bindOperation(context, enqueueAutoTaggingBackfill).call(receiver, {
      rule_id: "r1",
      ...library,
    });
    await vi.waitFor(() => expect(callFunction).toHaveBeenCalledOnce());
    expect(callFunction.mock.calls[0][2]).toEqual({ accessToken: "token-1" });
  });
});
