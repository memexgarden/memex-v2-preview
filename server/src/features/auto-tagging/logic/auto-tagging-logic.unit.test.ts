import { Effect } from "effect";
import type { AutoTaggingConditionExpression } from "@app/common/features/auto-tagging/types";
import { describe, expect, it } from "vitest";
import {
  CONTENT_ID,
  USER_ID,
  createAutoTaggingLogicKit,
  rule,
} from "./test-auto-tagging-logic";

const contentType = (type: "web" | "pdf"): AutoTaggingConditionExpression => ({
  type: "contentType",
  contentType: type,
});
const keyword = (text: string): AutoTaggingConditionExpression => ({
  type: "keyword",
  text,
});
const tag = (tagId: string): AutoTaggingConditionExpression => ({
  type: "tag",
  tagId,
});
const ai = (prompt: string): AutoTaggingConditionExpression => ({
  type: "aiPrompt",
  prompt,
});
const not = (
  child: AutoTaggingConditionExpression,
): AutoTaggingConditionExpression => ({ type: "not", child });
const group = (
  operator: "AND" | "OR",
  ...children: AutoTaggingConditionExpression[]
): AutoTaggingConditionExpression => ({ type: "group", operator, children });

describe("AutoTaggingLogic conditions", () => {
  it.each<[string, AutoTaggingConditionExpression, boolean]>([
    ["the content type", contentType("web"), true],
    ["another content type", contentType("pdf"), false],
    ["a tag of the content", tag("present"), true],
    ["a tag that is missing", tag("missing"), false],
    ["a keyword of the title", keyword("rust"), true],
    ["a keyword of the text", keyword("borrows"), true],
    ["a keyword that is missing", keyword("python"), false],
    ["an empty AI prompt", ai("  "), true],
    ["not", not(tag("missing")), true],
    ["AND with a miss", group("AND", tag("present"), tag("missing")), false],
    ["OR with a hit", group("OR", tag("missing"), tag("present")), true],
    ["OR without a hit", group("OR", tag("missing"), tag("other")), false],
  ])("decides %s without AI", async (_name, expression, applies) => {
    const kit = createAutoTaggingLogicKit({
      rules: [rule("a", { condition_expression: expression })],
      contentTagIds: ["present"],
    });

    const result = await Effect.runPromise(kit.apply());

    expect(result.appliedTagIds).toEqual(applies ? ["tag-a"] : []);
    expect(kit.classifyInputs).toEqual([]);
  });

  it("asks AI only when the other conditions do not decide", async () => {
    const kit = createAutoTaggingLogicKit({
      rules: [
        rule("open", {
          condition_expression: group("AND", tag("present"), ai(" systems ")),
        }),
        rule("closed", {
          condition_expression: group("AND", tag("missing"), ai("closed")),
        }),
        rule("done", {
          condition_expression: group("OR", ai("done"), tag("present")),
        }),
        rule("not", { condition_expression: not(ai("cooking")) }),
      ],
      contentTagIds: ["present"],
      answers: {
        systems: { shouldApply: true, confidence: 5, reason: "About Rust" },
      },
    });

    const result = await Effect.runPromise(kit.apply());

    expect(kit.classifyInputs).toEqual([
      {
        tags: [
          {
            taskId: "open:root.1",
            ruleId: "open",
            tagName: "Tag open",
            prompt: "systems",
            contentContext: "Rust news\n\nOwnership and borrows",
          },
          {
            taskId: "not:root.not",
            ruleId: "not",
            tagName: "Tag not",
            prompt: "cooking",
            contentContext: "Rust news\n\nOwnership and borrows",
          },
        ],
      },
    ]);
    expect(result).toEqual({
      appliedTagIds: ["tag-done", "tag-open", "tag-not"],
      aiEvaluations: [
        {
          taskId: "open:root.1",
          ruleId: "open",
          shouldApply: true,
          confidence: 5,
          reason: "About Rust",
        },
        {
          taskId: "not:root.not",
          ruleId: "not",
          shouldApply: false,
          confidence: -1,
          reason: "",
        },
      ],
    });
  });

  it("reads the conditions of a rule without an expression", async () => {
    const kit = createAutoTaggingLogicKit({
      rules: [
        rule("any"),
        rule("type", { content_types: ["web", "pdf"] }),
        rule("other-type", { content_types: ["pdf"] }),
        rule("text", { text_queries: ["Python, RUST "] }),
        rule("type-and-text", {
          content_types: ["web"],
          text_queries: ["python"],
        }),
        rule("text-or-ai", {
          text_queries: ["python"],
          ai_prompt: " systems ",
        }),
      ],
      answers: { systems: { shouldApply: true, confidence: 3, reason: "r" } },
    });

    const result = await Effect.runPromise(kit.apply());

    expect(result.appliedTagIds).toEqual([
      "tag-any",
      "tag-type",
      "tag-text",
      "tag-text-or-ai",
    ]);
    expect(kit.classifyInputs[0].tags.map((entry) => entry.taskId)).toEqual([
      "text-or-ai:root.1",
    ]);
  });
});

describe("AutoTaggingLogic writes", () => {
  it("keeps the best decision for a tag, and the relevance of a view rule", async () => {
    const rubric = {} as NonNullable<
      ReturnType<typeof rule>["relevance_rubric"]
    >;
    const kit = createAutoTaggingLogicKit({
      rules: [
        rule("low", {
          add_tag_ids: ["shared", "low"],
          condition_expression: group("OR", ai("one"), ai("two")),
        }),
        rule("high", {
          add_tag_ids: ["shared", "extra"],
          ai_prompt: "three",
          classification_revision: 3,
        }),
        rule("view-hit", {
          ai_prompt: "four",
          relevance_rubric: rubric,
          classification_revision: 2,
          relevance_view_id: "view-1",
          relevance_ai_filter_id: "filter-1",
        }),
        rule("view-miss", {
          ai_prompt: "five",
          relevance_rubric: rubric,
          classification_revision: 4,
          relevance_view_id: "view-2",
          relevance_ai_filter_id: "filter-2",
        }),
        rule("plain-miss", { ai_prompt: "six" }),
      ],
      answers: {
        one: { shouldApply: true, confidence: 2, reason: "one" },
        two: { shouldApply: true, confidence: 3, reason: "two" },
        three: { shouldApply: true, confidence: 5, reason: "three" },
        four: {
          shouldApply: true,
          confidence: 4,
          relevanceScore: 4,
          reason: "four",
        },
        five: { reason: "five" },
      },
    });

    const result = await Effect.runPromise(kit.apply());

    expect(result.appliedTagIds).toEqual([
      "shared",
      "low",
      "extra",
      "tag-view-hit",
    ]);
    const target = { userId: USER_ID, contentEntityId: CONTENT_ID };
    expect(kit.calls).toEqual([
      ["removeTags", { ...target, tagIds: ["tag-view-miss"] }],
      [
        "upsertClassifications",
        {
          ...target,
          classifications: [
            {
              ruleId: "view-hit",
              viewId: "view-1",
              aiFilterId: "filter-1",
              revision: 2,
              relevanceScore: 4,
              explanation: "four",
            },
            {
              ruleId: "view-miss",
              viewId: "view-2",
              aiFilterId: "filter-2",
              revision: 4,
              relevanceScore: null,
              explanation: "five",
            },
          ],
        },
      ],
      [
        "addTags",
        {
          ...target,
          tagIds: ["shared", "low", "extra", "tag-view-hit"],
          tagConfidences: { shared: 5, low: 3, extra: 5, "tag-view-hit": 4 },
          tagReasons: {
            shared: "three",
            low: "two",
            extra: "three",
            "tag-view-hit": "four",
          },
          tagClassificationRevisions: {
            shared: 3,
            extra: 3,
            "tag-view-hit": 2,
          },
        },
      ],
    ]);
  });

  it("sends at most 50,000 characters of the content once", async () => {
    const kit = createAutoTaggingLogicKit({
      rules: [rule("a", { ai_prompt: "systems" })],
      entity: {
        metadata: {
          title: "Title",
          description: "Title",
          full_text: "x".repeat(60_000),
        },
      },
    });

    await Effect.runPromise(kit.apply());

    const context = kit.classifyInputs[0].tags[0].contentContext!;
    expect(context).toHaveLength(50_000);
    expect(context.slice(0, 9)).toBe("Title\n\nxx");
  });
});

describe("AutoTaggingLogic failures", () => {
  const aiRules = [rule("a", { ai_prompt: "systems" })];

  it.each([
    [
      "content that is missing",
      { rules: aiRules, entity: null },
      "Auto-tagging content could not be loaded",
    ],
    [
      "content without text",
      { rules: aiRules, entity: { metadata: {} } },
      "Auto-tagging requires source text or completed media enrichment",
    ],
    [
      "a missing AI service",
      { rules: aiRules, aiService: "none" as const },
      "Auto-tagging AI service is not configured",
    ],
    [
      "a rule that AI did not evaluate",
      { rules: aiRules, answers: { systems: null } },
      "Auto-tagging did not evaluate every applicable AI rule",
    ],
    [
      "a rule that AI evaluated twice",
      { rules: aiRules, repeatAnswers: true },
      "Auto-tagging did not evaluate every applicable AI rule",
    ],
  ])("fails for %s and writes nothing", async (_name, options, message) => {
    const kit = createAutoTaggingLogicKit(options);

    await expect(Effect.runPromise(kit.apply())).rejects.toThrow(message);
    expect(kit.calls).toEqual([]);
  });

  it("applies nothing without a user, without rules, or to a selector", async () => {
    const nothing = { appliedTagIds: [], aiEvaluations: [] };
    const kit = createAutoTaggingLogicKit({ rules: [rule("a")] });
    const selector = createAutoTaggingLogicKit({
      rules: [rule("a")],
      entity: { type: "selector" },
    });

    await expect(
      Effect.runPromise(
        kit.logic.applyAutoTagging({
          userId: " ",
          contentEntityId: CONTENT_ID,
        }),
      ),
    ).resolves.toEqual(nothing);
    await expect(Effect.runPromise(kit.apply(["unknown"]))).resolves.toEqual(
      nothing,
    );
    await expect(Effect.runPromise(selector.apply())).resolves.toEqual(nothing);
    expect([...kit.calls, ...selector.calls]).toEqual([]);
  });
});

describe("AutoTaggingLogic for many users", () => {
  it("applies the rules of each user one time, with the AI service of the user", async () => {
    const kit = createAutoTaggingLogicKit({
      rules: {
        "user-1": [rule("a"), rule("b", { ai_prompt: "systems" })],
        "user-2": [rule("c", { ai_prompt: "systems" })],
        "user-3": [],
      },
      aiService: "per-user",
      answers: { systems: { shouldApply: true, confidence: 3, reason: "r" } },
    });

    const result = await Effect.runPromise(
      kit.logic.applyAutoTaggingForUsers({
        userIds: ["user-1", " user-2 ", "user-1", "", "user-3"],
        contentEntityId: CONTENT_ID,
      }),
    );

    expect(result).toEqual({
      appliedTagIdsByUserId: {
        "user-1": ["tag-a", "tag-b"],
        "user-2": ["tag-c"],
      },
      skippedAiReasonsByUserId: {},
    });
    expect(kit.serviceUserIds).toEqual(["user-1", "user-2"]);
  });
});
