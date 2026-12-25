import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import {
  runOnTestServer,
  seedOwnNote,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { RULES_TABLE, setupManagerApp } from "./test-auto-tagging-app";
import { group } from "./test-auto-tagging-manager-logic";

runOnTestServer();

/** The second account signs in, and the page still shows the first one. */
async function setup() {
  const app = await setupManagerApp();
  const ruleId = await app.insertRule();
  await app.plugin.loadRulesIntoCache({ force: true });
  const { page } = await seedOwnNote(app);
  await app.sql.query(
    "insert into public.user_content_entities (user_id, content_id) values ($1, $2)",
    [app.secondUser.id, page],
  );
  return {
    ...app,
    ruleId,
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
    storedQueue: async () => {
      const { rows } = await app.sql.query(
        `select user_id, result_payload->'autoTaggingBackfill'->>'ruleId' as rule_id
           from public.content_processing_requests
          where user_id = any($1::uuid[]) and content_entity_id = $2 and source = 'auto-tagging-backfill'`,
        [[app.firstUser.id, app.secondUser.id], page],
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

it("applies a rule to the library of its account", async () => {
  const app = await setup();
  app.draftRule();

  app.logic.applyToFullLibrary();
  await vi.waitFor(
    () => expect(app.logic.state.fullLibraryApplyState).not.toBe("running"),
    { timeout: 10_000 },
  );

  expect(app.logic.state.errorMessage).toBeNull();
  const rules = await app.storedRules();
  expect(await app.storedQueue()).toEqual([
    {
      user_id: app.firstUser.id,
      rule_id: rules.find(({ id }) => id !== app.ruleId)!.id,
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

  expect(await app.storedRules()).toHaveLength(2);
  expect(await app.rulesOfSecond()).toEqual([]);
  expect(await app.storedQueue()).toEqual([]);
  expect(app.logic.state.errorMessage).toContain("Your account changed.");
});
