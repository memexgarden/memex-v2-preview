import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { AutoTaggingStorage } from "./auto-tagging-storage";
import {
  createRecordingDatabase,
  isNextPage,
  pages,
  type RecordedQuery,
} from "./test-recording-database";

const DB_ERROR = new Error("database down");

const RUBRIC = {
  version: 1,
  notRelevantDescription: "Not about owls",
  levels: [1, 2, 3, 4, 5].map((score) => ({
    score,
    label: `Level ${score}`,
    description: `Owls, level ${score}`,
  })),
};

function ruleRow(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    user_id: "u1",
    tag_id: "t1",
    add_tag_ids: ["t1", "t2"],
    text_queries: ["owl"],
    ai_prompt: null,
    content_types: ["web", "not-a-type"],
    condition_expression: { type: "keyword", text: "owl" },
    ...extra,
  };
}

function storageWith(answers: Parameters<typeof createRecordingDatabase>[0]) {
  const { db, takeQueries } = createRecordingDatabase(answers);
  return { storage: new AutoTaggingStorage({ db }), takeQueries };
}

const ids = (count: number, prefix = "c") =>
  Array.from({ length: count }, (_, index) => `${prefix}${index}`);

describe("AutoTaggingStorage rules", () => {
  it("reads the active rules with their tag names and relevance rubric", async () => {
    const { storage, takeQueries } = storageWith({
      user_auto_tagging_rules: [
        ruleRow("r1"),
        ruleRow("r2", {
          add_tag_ids: null,
          text_queries: null,
          content_types: null,
          condition_expression: { type: "unknown" },
        }),
        ruleRow("no-tag", { tag_id: null }),
        ruleRow("deleted-tag", { tag_id: "gone", add_tag_ids: ["gone"] }),
      ],
      user_tags: [
        { id: "t1", name: "Birds" },
        { id: "t2", name: "Night" },
      ],
      view_ai_filter_artifacts: [
        { auto_tagging_rule_id: "r1", view_id: "v1", ai_filter_id: "f1" },
        { auto_tagging_rule_id: "r2", view_id: "v1", ai_filter_id: "f2" },
      ],
      views: [
        {
          id: "v1",
          revision: 7,
          ai_filters: [
            { id: "f1", relevanceRubric: RUBRIC, relevanceRevision: 3 },
            { id: "f2", relevanceRubric: RUBRIC, relevanceRevision: 0 },
          ],
        },
      ],
    });

    const rules = await Effect.runPromise(storage.getActiveRules("u1"));

    expect(rules.map(({ id }) => id)).toEqual(["r1", "r2"]);
    expect(rules[0]).toMatchObject({
      tag_name: "Birds",
      add_tag_ids: ["t1", "t2"],
      add_tag_names: ["Birds", "Night"],
      content_types: ["web"],
      condition_expression: { type: "keyword", text: "owl" },
      classification_revision: 3,
      relevance_view_id: "v1",
      relevance_ai_filter_id: "f1",
    });
    expect(rules[0].relevance_rubric).toEqual(RUBRIC);
    expect(rules[1]).toMatchObject({
      add_tag_ids: ["t1"],
      add_tag_names: ["Birds"],
      text_queries: [],
      content_types: [],
      condition_expression: null,
      // An invalid revision of the filter falls back to the view.
      classification_revision: 7,
    });
    expect(takeQueries()).toMatchInlineSnapshot(`
      [
        "user_auto_tagging_rules | select(id, user_id, tag_id, add_tag_ids, text_queries, ai_prompt, content_types, condition_expression) | eq(user_id, u1) | eq(enabled, true) | abortSignal({})",
        "user_tags | select(id, name) | in(id, ["t1","t2","gone"]) | abortSignal({})",
        "view_ai_filter_artifacts | select(auto_tagging_rule_id, view_id, ai_filter_id) | in(auto_tagging_rule_id, ["r1","r2","no-tag","deleted-tag"]) | abortSignal({})",
        "views | select(id, revision, ai_filters) | in(id, ["v1"]) | abortSignal({})",
      ]
    `);
  });

  it("reads enabled rules by ID, and nothing without an ID or a tag", async () => {
    const { storage, takeQueries } = storageWith({
      user_auto_tagging_rules: [
        ruleRow("r1", { tag_id: null, add_tag_ids: null }),
      ],
    });
    expect(
      await Effect.runPromise(
        storage.getEnabledRulesByIds({ userId: "u1", ruleIds: [" "] }),
      ),
    ).toEqual([]);
    expect(takeQueries()).toEqual([]);
    expect(
      await Effect.runPromise(
        storage.getEnabledRulesByIds({
          userId: "u1",
          ruleIds: [" r1 ", "r1"],
        }),
      ),
    ).toEqual([]);
    expect(takeQueries()).toMatchInlineSnapshot(`
      [
        "user_auto_tagging_rules | select(id, user_id, tag_id, add_tag_ids, text_queries, ai_prompt, content_types, condition_expression) | eq(user_id, u1) | in(id, ["r1"]) | eq(enabled, true) | abortSignal({})",
      ]
    `);
  });
});

describe("AutoTaggingStorage tags", () => {
  it("groups tag IDs by library row and by content, in chunks of 500", async () => {
    const answerTags = (query: RecordedQuery) =>
      query.calls.some(({ args }) => args.includes("content_entity_id"))
        ? isNextPage(query)
          ? []
          : [
              { id: "row1", content_entity_id: "c0", tag_id: "t1" },
              { id: "row2", content_entity_id: "c0", tag_id: "t2" },
              { id: "row3", content_entity_id: "c1", tag_id: null },
            ]
        : [{ user_library_id: "l0", tag_id: "t1" }];
    const { storage, takeQueries } = storageWith({
      user_content_entity_tags: answerTags,
    });
    expect(await storage.getTagIdsByUserLibraryIds(["l0", "l0", " "])).toEqual(
      new Map([["l0", new Set(["t1"])]]),
    );
    expect(takeQueries()).toEqual([
      'user_content_entity_tags | select(user_library_id, tag_id) | in(user_library_id, ["l0"])',
    ]);
    expect(
      await Effect.runPromise(
        storage.getTagIdsByContentEntityIds({
          userId: "u1",
          contentEntityIds: ids(501),
        }),
      ),
    ).toEqual(new Map([["c0", new Set(["t1", "t2"])]]));
    const queries = takeQueries();
    expect(queries).toHaveLength(4);
    expect(queries.slice(2)).toEqual([
      'user_content_entity_tags | select(id, content_entity_id, tag_id) | eq(user_id, u1) | in(content_entity_id, ["c500"]) | gt(id, 00000000-0000-0000-0000-000000000000) | order(id) | limit(1000) | abortSignal({})',
      'user_content_entity_tags | select(id, content_entity_id, tag_id) | eq(user_id, u1) | in(content_entity_id, ["c500"]) | gt(id, row3) | order(id) | limit(1000) | abortSignal({})',
    ]);
  });

  it("reads revisions by content and tag, and the newest relevance", async () => {
    const { storage, takeQueries } = storageWith({
      user_content_entity_tags: [
        { content_entity_id: "c1", tag_id: "t1", classification_revision: 2 },
        {
          content_entity_id: "c1",
          tag_id: "t2",
          classification_revision: null,
        },
      ],
      view_ai_filter_classifications: [
        {
          id: "row1",
          content_entity_id: "c1",
          classification_revision: 1,
          relevance_score: 5,
        },
        {
          id: "row2",
          content_entity_id: "c1",
          classification_revision: 3,
          relevance_score: 2,
        },
        {
          id: "row3",
          content_entity_id: "c1",
          classification_revision: 2,
          relevance_score: 4,
        },
      ],
    });
    expect(
      await storage.getTagClassificationRevisionsByContentEntityIds({
        userId: "u1",
        contentEntityIds: ["c1"],
        tagIds: ["t1", "t2"],
      }),
    ).toEqual(
      new Map([
        [
          "c1",
          new Map([
            ["t1", 2],
            ["t2", null],
          ]),
        ],
      ]),
    );
    expect(
      await Effect.runPromise(
        storage.getRelevanceClassificationsByContentEntityIds({
          ruleId: "r1",
          contentEntityIds: ["c1"],
        }),
      ),
    ).toEqual(new Map([["c1", { revision: 3, relevanceScore: 2 }]]));
    expect(takeQueries()).toMatchInlineSnapshot(`
      [
        "user_content_entity_tags | select(content_entity_id, tag_id, classification_revision) | eq(user_id, u1) | in(content_entity_id, ["c1"]) | in(tag_id, ["t1","t2"])",
        "view_ai_filter_classifications | select(id, content_entity_id, classification_revision, relevance_score) | eq(auto_tagging_rule_id, r1) | in(content_entity_id, ["c1"]) | gt(id, 00000000-0000-0000-0000-000000000000) | order(id) | limit(1000) | abortSignal({})",
        "view_ai_filter_classifications | select(id, content_entity_id, classification_revision, relevance_score) | eq(auto_tagging_rule_id, r1) | in(content_entity_id, ["c1"]) | gt(id, row3) | order(id) | limit(1000) | abortSignal({})",
      ]
    `);
  });

  it("stores classifications and removes tags, and skips empty writes", async () => {
    const { storage, takeQueries } = storageWith({});
    const target = { userId: "u1", contentEntityId: "c1" };
    await storage.upsertRelevanceClassifications({
      ...target,
      classifications: [],
    });
    await storage.removeTagsFromContentEntity({ ...target, tagIds: [] });
    await storage.addTagsToContentEntity({ ...target, tagIds: [] });
    expect(takeQueries()).toEqual([]);

    await storage.removeTagsFromContentEntity({ ...target, tagIds: ["t1"] });
    await storage.upsertRelevanceClassifications({
      ...target,
      classifications: [
        {
          ruleId: "r1",
          viewId: "v1",
          aiFilterId: "f1",
          revision: 2,
          relevanceScore: 4,
          explanation: "why",
        },
      ],
    });
    const [removal, upsert] = takeQueries();
    expect(removal).toBe(
      'user_content_entity_tags | delete() | eq(user_id, u1) | eq(content_entity_id, c1) | in(tag_id, ["t1"])',
    );
    expect(
      upsert.replace(/"classified_at":"[^"]+"/, '"classified_at":"T"'),
    ).toBe(
      'view_ai_filter_classifications | upsert([{"user_id":"u1","view_id":"v1","ai_filter_id":"f1","auto_tagging_rule_id":"r1","content_entity_id":"c1","classification_revision":2,"relevance_score":4,"explanation":"why","classified_at":"T"}], {"onConflict":"auto_tagging_rule_id,content_entity_id,classification_revision"})',
    );
  });

  it("replaces a tag row only when it has a confidence or a revision", async () => {
    const { storage, takeQueries } = storageWith({
      user_content_entities: [{ id: null }, { id: "l1" }],
    });
    await storage.addTagsToContentEntity({
      userId: "u1",
      contentEntityId: "c1",
      tagIds: ["plain", "ai", "plain", "revised"],
      tagConfidences: { ai: 90 },
      tagReasons: { ai: "why", plain: "not stored" },
      tagClassificationRevisions: { revised: 4 },
    });
    expect(takeQueries()).toMatchInlineSnapshot(`
      [
        "user_content_entities | select(id) | eq(user_id, u1) | eq(content_id, c1)",
        "user_content_entity_tags | upsert([{"user_library_id":"l1","user_id":"u1","content_entity_id":"c1","tag_id":"plain"}], {"onConflict":"user_id,tag_id,content_entity_id","ignoreDuplicates":true})",
        "user_content_entity_tags | upsert([{"user_library_id":"l1","user_id":"u1","content_entity_id":"c1","tag_id":"ai","confidence":90,"reason":"why"},{"user_library_id":"l1","user_id":"u1","content_entity_id":"c1","tag_id":"revised","classification_revision":4}], {"onConflict":"user_id,tag_id,content_entity_id"})",
      ]
    `);
  });

  it("reports a failed write of either tag group", async () => {
    const { storage } = storageWith({ user_content_entity_tags: DB_ERROR });
    const write = { userId: "u1", contentEntityId: "c1", tagIds: ["t1"] };
    await expect(storage.addTagsToContentEntity(write)).rejects.toBe(DB_ERROR);
    await expect(
      storage.addTagsToContentEntity({ ...write, tagConfidences: { t1: 1 } }),
    ).rejects.toBe(DB_ERROR);
  });
});

describe("AutoTaggingStorage backfill targets", () => {
  it("reads folders, views, shares and the content of an expression", async () => {
    const { storage, takeQueries } = storageWith({
      user_folders: [
        { id: "f1", user_id: "u1", members: [{ id: "t1" }] },
        { id: "f2", user_id: null, members: "broken" },
      ],
      views: [{ id: "v1", user_id: "u1", scope: { expression: { a: 1 } } }],
      shared_resources: [{ id: "s1" }],
      shared_resource_grants: [{ id: "g1" }],
      "rpc:memex_search_view_expression_content_ids": [{ id: "c1" }],
    });
    expect(
      await Effect.runPromise(storage.listBackfillFolderRows(["f1", "f2"])),
    ).toEqual([
      { id: "f1", userId: "u1", members: [{ id: "t1" }] },
      { id: "f2", userId: null, members: [] },
    ]);
    expect(await Effect.runPromise(storage.getBackfillView("v1"))).toEqual({
      id: "v1",
      userId: "u1",
      expression: { a: 1 },
    });
    expect(await Effect.runPromise(storage.getSharedViewResourceId("v1"))).toBe(
      "s1",
    );
    expect(
      await Effect.runPromise(
        storage.hasActiveSharedViewGrant({
          userId: "u2",
          sharedResourceId: "s1",
        }),
      ),
    ).toBe(true);
    expect(
      await Effect.runPromise(
        storage.listViewExpressionContentEntityIds({
          expression: { a: 1 },
          viewOwnerId: "u1",
          tagUserIds: ["u1", " u2 ", "u1"],
          universeContentEntityIds: ["c1", "c1"],
        }),
      ),
    ).toEqual(["c1"]);
    expect(takeQueries()).toMatchInlineSnapshot(`
      [
        "user_folders | select(id, user_id, members) | in(id, ["f1","f2"]) | abortSignal({})",
        "views | select(id, user_id, scope) | eq(id, v1) | abortSignal({}) | maybeSingle()",
        "shared_resources | select(id) | eq(resource_type, view) | eq(view_id, v1) | abortSignal({}) | maybeSingle()",
        "shared_resource_grants | select(id) | eq(shared_resource_id, s1) | eq(grantee_user_id, u2) | is(revoked_at, null) | abortSignal({}) | maybeSingle()",
        "rpc:memex_search_view_expression_content_ids | args({"p_expression":{"a":1},"p_view_owner_id":"u1","p_tag_user_ids":["u1","u2"],"p_universe_content_ids":["c1","c1"]}) | select(id:content_id) | gt(content_id, 00000000-0000-0000-0000-000000000000) | order(content_id) | limit(1000) | abortSignal({})",
        "rpc:memex_search_view_expression_content_ids | args({"p_expression":{"a":1},"p_view_owner_id":"u1","p_tag_user_ids":["u1","u2"],"p_universe_content_ids":["c1","c1"]}) | select(id:content_id) | gt(content_id, c1) | order(content_id) | limit(1000) | abortSignal({})",
      ]
    `);
  });

  it("gives null or false for a missing view, share or grant", async () => {
    const { storage } = storageWith({});
    expect(await Effect.runPromise(storage.getBackfillView("v1"))).toBeNull();
    expect(
      await Effect.runPromise(storage.getSharedViewResourceId("v1")),
    ).toBeNull();
    expect(
      await Effect.runPromise(
        storage.hasActiveSharedViewGrant({
          userId: "u2",
          sharedResourceId: "s1",
        }),
      ),
    ).toBe(false);
  });

  it("pages through the tagged content and the AI connections", async () => {
    const row = (index: number) => ({
      content_entity_id: `c${index}`,
      user_id: `u${index}`,
      validated_at: index === 0 ? null : "validated",
      updated_at: "updated",
    });
    const { storage, takeQueries } = storageWith({
      user_content_entity_tags: pages(2, row),
      ai_runtime_connections: pages(1, row),
    });
    const content = await Effect.runPromise(
      storage.listTagTargetContentEntityIds({
        userId: "u1",
        tagIds: ["t1"],
      }),
    );
    expect(content).toHaveLength(1002);
    const connections = await storage.listConnectedAiRuntimeConnections({
      userId: "u1",
    });
    expect(connections).toHaveLength(1001);
    expect(connections.slice(0, 2)).toEqual([
      { userId: "u0", connectedAt: "updated" },
      { userId: "u1", connectedAt: "validated" },
    ]);
    expect(takeQueries()).toMatchInlineSnapshot(`
      [
        "user_content_entity_tags | select(content_entity_id) | eq(user_id, u1) | in(tag_id, ["t1"]) | order(id) | range(0, 999) | abortSignal({})",
        "user_content_entity_tags | select(content_entity_id) | eq(user_id, u1) | in(tag_id, ["t1"]) | order(id) | range(1000, 1999) | abortSignal({})",
        "ai_runtime_connections | select(user_id, validated_at, updated_at) | eq(status, connected) | order(id) | eq(user_id, u1) | range(0, 999)",
        "ai_runtime_connections | select(user_id, validated_at, updated_at) | eq(status, connected) | order(id) | eq(user_id, u1) | range(1000, 1999)",
      ]
    `);
  });
});
