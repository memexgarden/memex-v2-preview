import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import { RULES_TABLE, setupManagerApp } from "./test-auto-tagging-app";
import { group } from "./test-auto-tagging-manager-logic";

const BACKFILL = "enqueue-auto-tagging-backfill";

/** The second account signs in, and the page still shows the first one. */
async function setup() {
  const app = await setupManagerApp();
  const requests: { input?: Record<string, unknown>; token?: string }[] = [];
  app.cloud.setMockResponse(
    BACKFILL,
    async (
      input?: Record<string, unknown>,
      options?: { accessToken?: string },
    ) => {
      requests.push({ input, token: options?.accessToken });
    },
  );
  const { calls } = watchCloudCalls(app);
  const ruleId = await app.insertRule();
  await app.plugin.loadRulesIntoCache({ force: true });
  return {
    ...app,
    ruleId,
    requests,
    calls,
    signInSecond: async () => {
      await app.switchTo(app.second);
      expect(app.globalLogic.state.user?.id).toBe(app.firstUser.id);
    },
    rulesOfSecond: async () => {
      const { rows } = await app.sql.query(
        `select id from public.${RULES_TABLE} where user_id = $1`,
        [app.secondUser.id],
      );
      return rows;
    },
    draftRule: () => {
      app.logic.startCreatingRule(app.birds);
      app.logic.setRulesExpression(group({ type: "keyword", text: "owl" }));
    },
  };
}

type TestApp = Awaited<ReturnType<typeof setup>>;

it.each<[string, (app: TestApp) => Effect.Effect<unknown, unknown>]>([
  [
    "a new rule",
    ({ plugin }) => plugin.createRule({ text_queries: ["owl"], enabled: true }),
  ],
  [
    "a change of a rule",
    ({ plugin, ruleId }) => plugin.updateRule(ruleId, { enabled: false }),
  ],
  ["the delete of a rule", ({ plugin, ruleId }) => plugin.deleteRule(ruleId)],
])("refuses %s after another account signed in", async (_name, write) => {
  const app = await setup();
  const before = await app.storedRules();
  await app.signInSecond();

  const writing = Effect.runPromise(write(app));
  await Promise.allSettled([writing]);

  expect(await app.rulesOfSecond()).toEqual([]);
  expect(await app.storedRules()).toEqual(before);
  await expect(writing).rejects.toThrow("Your account changed.");
});

it("shows why a new rule was not saved", async () => {
  const app = await setup();
  app.draftRule();
  await app.signInSecond();

  expect(await app.logic.saveCurrentRule()).toBeNull();

  expect(await app.rulesOfSecond()).toEqual([]);
  expect(app.logic.state).toMatchObject({
    mode: "edit",
    errorMessage:
      "Your account changed. Check which account is signed in, then try again.",
  });
});

it("applies a rule to the library with the token of its account", async () => {
  const app = await setup();
  app.draftRule();

  app.logic.applyToFullLibrary();
  await vi.waitFor(() =>
    expect(app.logic.state.isBackfillQueueOpen).toBe(true),
  );

  const created = (await app.storedRules()).find(({ id }) => id !== app.ruleId);
  expect(app.requests).toEqual([
    {
      input: { rule_id: created!.id, target: { type: "library" } },
      token: app.first.access_token,
    },
  ]);
});

it("does not apply a rule to the library of an account that signs in during its save", async () => {
  const app = await setup();
  app.draftRule();
  const write = app.holdNext(RULES_TABLE);

  app.logic.applyToFullLibrary();
  await write.reached;
  await app.signInSecond();
  // The page learns of the next account before the rule is saved.
  app.globalLogic.acceptAuthenticatedUser(app.secondUser);
  write.release();
  await vi.waitFor(() =>
    expect(app.logic.state.fullLibraryApplyState).not.toBe("running"),
  );

  expect(app.requests).toEqual([]);
  expect(app.logic.state.errorMessage).toContain("Your account changed.");
});
