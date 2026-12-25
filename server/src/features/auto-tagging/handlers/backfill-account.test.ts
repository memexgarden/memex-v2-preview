/** Backend entry: `enqueue-auto-tagging-backfill` with the token of an account. */
import { expect, it, onTestFinished } from "vitest";
import { createTestBackend, type TestUser } from "../../core/tests/api";
import { createAiPromptRulesKit } from "../testing/test-ai-prompt-rules";

/** Two accounts with a page each. Only the first one has a rule. */
async function setup() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const kit = createAiPromptRulesKit(backend);
  const first = await backend.createUser();
  const second = await backend.createUser();
  const pageOfFirst = await kit.addPage(first, "Sourdough");
  await kit.addPage(second, "Baguette");
  const ruleId = await kit.createRule(first, {
    add_tag_ids: [await kit.createTag(first, "Bread baking")],
    condition_expression: { type: "keyword", text: "bread" },
  });
  return {
    first,
    second,
    pageOfFirst,
    ruleId,
    applyRule: (user: TestUser) =>
      backend.callFunction("enqueue-auto-tagging-backfill", {
        as: user,
        body: { rule_id: ruleId, target: { type: "library" } },
      }),
    queue: async () => {
      const { rows } = await backend.db.query(
        `select user_id, content_entity_id,
                result_payload->'autoTaggingBackfill'->>'ruleId' as rule_id
           from public.content_processing_requests
          where user_id = any($1::uuid[]) and source = 'auto-tagging-backfill'`,
        [[first.id, second.id]],
      );
      return rows;
    },
  };
}

it("queues the library of the account whose token the request has", async () => {
  const { first, pageOfFirst, ruleId, applyRule, queue } = await setup();

  expect((await applyRule(first)).status).toBe(200);

  expect(await queue()).toEqual([
    { user_id: first.id, content_entity_id: pageOfFirst, rule_id: ruleId },
  ]);
});

it("queues nothing for the rule of another account", async () => {
  const { second, applyRule, queue } = await setup();

  expect((await applyRule(second)).status).toBeGreaterThanOrEqual(400);

  expect(await queue()).toEqual([]);
});
