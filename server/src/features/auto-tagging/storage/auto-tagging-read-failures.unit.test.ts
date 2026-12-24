import { Effect } from "effect";
import { expect, it } from "vitest";
import { AutoTaggingStorage } from "./auto-tagging-storage";
import { createRecordingDatabase } from "./test-recording-database";

it("fails the read of a rule whose relevance rubric is not valid", async () => {
  const { db } = createRecordingDatabase({
    user_auto_tagging_rules: [
      { id: "r1", user_id: "u1", tag_id: "t1", add_tag_ids: ["t1"] },
    ],
    user_tags: [{ id: "t1", name: "Birds" }],
    view_ai_filter_artifacts: [
      { auto_tagging_rule_id: "r1", view_id: "v1", ai_filter_id: "f1" },
    ],
    views: [
      {
        id: "v1",
        revision: 1,
        ai_filters: [{ id: "f1", relevanceRubric: { version: 2 } }],
      },
    ],
  });
  const read = new AutoTaggingStorage({ db }).getEnabledRulesByIds({
    userId: "u1",
    ruleIds: ["r1"],
  });

  expect(await Effect.runPromise(Effect.flip(read))).toEqual(
    new Error("Unsupported relevance rubric version"),
  );
});

it("fails the read of an indexed chunk without text", async () => {
  const { db } = createRecordingDatabase({
    content_search_chunks: [{ content_entity_id: "c1", text: null }],
  });
  const read = new AutoTaggingStorage({ db }).listIndexedChunkRows(["c1"]);

  expect(await Effect.runPromise(Effect.flip(read))).toBeInstanceOf(Error);
});
