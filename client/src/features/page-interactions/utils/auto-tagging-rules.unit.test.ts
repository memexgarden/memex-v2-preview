import { getEventListeners } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  enqueueAutoTaggingBackfill,
  getAutoTaggingBackfillEstimate,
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
  const context = {
    deps: {
      services: {
        auth: {
          getCurrentUser: async () => ({ uid: "user-1" }),
          getCurrentSession: async () => ({ accessToken: "token-1" }),
        },
        cloudFunctions: { callFunction },
      },
    },
    getRunSignal: () => run.signal,
    events: { emitDetached: () => {} },
  } as unknown as OperationContext;
  const receiver = { rpcContext: { signal: caller.signal } };
  return { run, caller, callFunction, context, receiver };
}

const library = { target: { type: "library" as const } };

describe("auto-tagging reads", () => {
  it.each(["caller", "run"] as const)(
    "aborts the database request when the %s stops",
    async (owner) => {
      const { modules, holdNext } = await setupSharedReadApp();
      const caller = new AbortController();
      const held = holdNext("user_auto_tagging_rules");
      const read = modules.pageInteractions.getAutoTaggingRules.call({
        rpcContext: { signal: caller.signal },
      });
      const request = await held.reached;
      expect(request.signal.aborted).toBe(false);
      const rejected = expect(read).rejects.toMatchObject({
        name: "AbortError",
      });
      if (owner === "caller") caller.abort();
      else await modules.pageInteractions.cleanup();
      await rejected;
      expect(request.signal.aborted).toBe(true);
      expect(getEventListeners(caller.signal, "abort")).toHaveLength(0);
      held.release();
    },
  );

  it("reads the account's saved rules only when the Effect runs", async () => {
    const { modules, storage, firstUser, second, switchTo } =
      await setupSharedReadApp();
    const logic = modules.pageInteractions;
    const rules = storage.pageInteractions.listTagRules({
      user_id: firstUser.id,
    });
    const { tagId } = await logic.createNewTag({ tagName: "tag" });
    const { ruleId } = await logic.createAutoTaggingRule({
      data: { tag_id: tagId, enabled: true },
    });
    const expected = [
      { id: ruleId, user_id: firstUser.id, tag_id: tagId, enabled: true },
    ];
    await expect(runBoundaryEffect(rules)).resolves.toMatchObject(expected);
    await expect(logic.getAutoTaggingRules()).resolves.toMatchObject(expected);
    await expect(
      storage.pageInteractions.getAutoTaggingRules({ user_id: firstUser.id }),
    ).resolves.toMatchObject(expected);
    await switchTo(second);
    await expect(logic.getAutoTaggingRules()).resolves.toEqual([]);
  });

  it("rejects a pre-aborted Storage read before sending a request", async () => {
    const { storage, firstUser, paths } = await setupSharedReadApp();
    const signal = AbortSignal.abort();
    await expect(
      storage.pageInteractions.getAutoTaggingRules({
        user_id: firstUser.id,
        signal,
      }),
    ).rejects.toBe(signal.reason);
    expect(paths).not.toContain("user_auto_tagging_rules");
  });

  it("preserves a database permission error", async () => {
    const { modules, sql } = await setupSharedReadApp();
    await sql.query(
      "revoke select on public.user_auto_tagging_rules from authenticated",
    );
    try {
      await withExpectedConsoleCalls({
        expectations: [
          {
            method: "error",
            messageIncludes:
              "permission denied for table user_auto_tagging_rules",
            maxCalls: 1,
          },
        ],
        run: async () => {
          await expect(
            modules.pageInteractions.getAutoTaggingRules(),
          ).rejects.toMatchObject({
            code: "42501",
            message: expect.stringContaining("permission denied"),
          });
        },
      });
    } finally {
      await sql.query(
        "grant select on public.user_auto_tagging_rules to authenticated",
      );
    }
  });

  it("starts no rule request when the caller stops during the user ID read", async () => {
    const { modules, services, paths } = await setupSharedReadApp();
    const caller = new AbortController();
    const readUser = services.auth.getCurrentUser;
    vi.spyOn(services.auth, "getCurrentUser").mockImplementationOnce(
      async () => {
        const user = await readUser();
        caller.abort();
        return user;
      },
    );
    const read = modules.pageInteractions.getAutoTaggingRules.call({
      rpcContext: { signal: caller.signal },
    });
    await expect(read).rejects.toMatchObject({ name: "AbortError" });
    // The database client sends its request some microtasks after the call.
    await new Promise((resolve) => setTimeout(resolve));
    expect(paths).not.toContain("user_auto_tagging_rules");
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
