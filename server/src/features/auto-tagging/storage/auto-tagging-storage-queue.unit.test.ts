import { Effect } from "effect";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { AutoTaggingStorage } from "./auto-tagging-storage";
import {
  callArgs,
  createRecordingDatabase,
  pages,
  type RecordedQuery,
} from "./test-recording-database";

function storageWith(answers: Parameters<typeof createRecordingDatabase>[0]) {
  const { db, takeQueries } = createRecordingDatabase(answers);
  return { storage: new AutoTaggingStorage({ db }), takeQueries };
}

function candidate(contentEntityId: string) {
  return {
    userLibraryId: `l-${contentEntityId}`,
    contentEntityId,
    contentType: "web",
    contentTitle: "Title",
  };
}

const isUpdate = (query: RecordedQuery) => callArgs(query, "update").length > 0;

describe("AutoTaggingStorage backfill queue", () => {
  it("restarts a queued request, leaves a running one, and adds the others", async () => {
    vi.useFakeTimers({ now: new Date("2026-04-10T10:00:00.000Z") });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const answerRequests = (query: RecordedQuery) => {
      if (isUpdate(query)) {
        // The request that started in the meantime matches no row.
        return callArgs(query, "eq")[1] === "running" ? [] : [{ id: "queued" }];
      }
      return [
        { id: "queued", content_entity_id: "c1" },
        { id: "older", content_entity_id: "c1" },
        { id: "running", content_entity_id: "c2" },
        { id: "orphan", content_entity_id: null },
      ];
    };
    const { storage, takeQueries } = storageWith({
      content_processing_requests: answerRequests,
    });
    expect(
      await storage.upsertBackfillQueueRows({
        userId: "u1",
        ruleId: "r1",
        target: { type: "library" },
        batchId: "b1",
        candidates: [candidate("c1"), candidate("c2"), candidate("c3")],
      }),
    ).toEqual({ queuedCount: 1, updatedCount: 1 });
    expect(takeQueries()).toMatchInlineSnapshot(`
      [
        "content_processing_requests | select(id, content_entity_id) | eq(source, auto-tagging-backfill) | eq(user_id, u1) | filter(original_payload->>rule_id, eq, r1) | in(overall_status, ["queued","running"]) | in(content_entity_id, ["c1","c2","c3"]) | order(created_at, {"ascending":false})",
        "content_processing_requests | update({"current_stage":"auto_tagging","overall_status":"queued","fetch_status":"skipped","fetch_finished_at":"2026-04-10T10:00:00.000Z","enrichment_status":"skipped","enrichment_finished_at":"2026-04-10T10:00:00.000Z","indexing_status":"skipped","indexing_finished_at":"2026-04-10T10:00:00.000Z","auto_tagging_status":"pending","auto_tagging_attempts":0,"auto_tagging_error":null,"auto_tagging_started_at":null,"auto_tagging_finished_at":null,"last_error_stage":null,"last_error_message":null,"original_payload":{"rule_id":"r1","target":{"type":"library"},"content_entity_id":"c1","user_library_id":"l-c1","batch_id":"b1"},"result_payload":{"autoTaggingBackfill":{"ruleId":"r1","batchId":"b1"}}}) | eq(id, queued) | or(and(overall_status.eq.queued,auto_tagging_status.eq.pending),and(overall_status.eq.running,updated_at.lt.2026-04-09T10:00:00.000Z)) | select(id) | maybeSingle()",
        "content_processing_requests | update({"current_stage":"auto_tagging","overall_status":"queued","fetch_status":"skipped","fetch_finished_at":"2026-04-10T10:00:00.000Z","enrichment_status":"skipped","enrichment_finished_at":"2026-04-10T10:00:00.000Z","indexing_status":"skipped","indexing_finished_at":"2026-04-10T10:00:00.000Z","auto_tagging_status":"pending","auto_tagging_attempts":0,"auto_tagging_error":null,"auto_tagging_started_at":null,"auto_tagging_finished_at":null,"last_error_stage":null,"last_error_message":null,"original_payload":{"rule_id":"r1","target":{"type":"library"},"content_entity_id":"c2","user_library_id":"l-c2","batch_id":"b1"},"result_payload":{"autoTaggingBackfill":{"ruleId":"r1","batchId":"b1"}}}) | eq(id, running) | or(and(overall_status.eq.queued,auto_tagging_status.eq.pending),and(overall_status.eq.running,updated_at.lt.2026-04-09T10:00:00.000Z)) | select(id) | maybeSingle()",
        "content_processing_requests | insert([{"source":"auto-tagging-backfill","user_id":"u1","content_entity_id":"c3","content_type":"web","original_payload":{"rule_id":"r1","target":{"type":"library"},"content_entity_id":"c3","user_library_id":"l-c3","batch_id":"b1"},"result_payload":{"autoTaggingBackfill":{"ruleId":"r1","batchId":"b1"}},"current_stage":"auto_tagging","overall_status":"queued","fetch_status":"skipped","fetch_finished_at":"2026-04-10T10:00:00.000Z","enrichment_status":"skipped","enrichment_finished_at":"2026-04-10T10:00:00.000Z","indexing_status":"skipped","indexing_finished_at":"2026-04-10T10:00:00.000Z","auto_tagging_status":"pending","auto_tagging_attempts":0,"auto_tagging_error":null,"auto_tagging_started_at":null,"auto_tagging_finished_at":null,"last_error_stage":null,"last_error_message":null}])",
      ]
    `);
  });

  it("adds requests in pages of 1000, and none without a candidate", async () => {
    const { storage, takeQueries } = storageWith({});
    const enqueue = (count: number) =>
      storage.upsertBackfillQueueRows({
        userId: "u1",
        ruleId: "r1",
        target: { type: "library" },
        batchId: "b1",
        candidates: Array.from({ length: count }, (_, index) =>
          candidate(`c${index}`),
        ),
      });
    expect(await enqueue(0)).toEqual({ queuedCount: 0, updatedCount: 0 });
    expect(takeQueries()).toEqual([]);
    expect(await enqueue(1001)).toEqual({ queuedCount: 1001, updatedCount: 0 });
    // Three chunks of the ID filter, then two pages of new rows.
    expect(
      takeQueries().map((query) => query.split(" | ")[1].slice(0, 6)),
    ).toEqual(["select", "select", "select", "insert", "insert"]);
  });

  it("lists the queue with the names of the content and the rule", async () => {
    const request = (id: string, extra: Record<string, unknown>) => ({
      id,
      content_entity_id: "c1",
      content_type: null,
      original_payload: { rule_id: " r1 " },
      overall_status: "running",
      auto_tagging_status: "skipped",
      auto_tagging_error: null,
      last_error_message: "last",
      created_at: "created",
      updated_at: "updated",
      auto_tagging_finished_at: null,
      ...extra,
    });
    const { storage, takeQueries } = storageWith({
      content_processing_requests: [
        request("q1", {}),
        request("q2", {
          content_entity_id: "gone",
          content_type: "web",
          original_payload: ["broken"],
          overall_status: "new-status",
          auto_tagging_status: "new-status",
          auto_tagging_error: "own",
        }),
        request("q3", { content_entity_id: null }),
      ],
      content_entities: [
        { id: "c1", type: "pdf", metadata: { title: " ", name: " Owls " } },
      ],
      user_auto_tagging_rules: [
        {
          id: "r1",
          user_id: "u1",
          tag_id: "t1",
          add_tag_ids: ["t1", "t2"],
          text_queries: [],
          ai_prompt: null,
          content_types: [],
          condition_expression: null,
        },
      ],
      user_tags: [
        { id: "t1", name: "Birds" },
        { id: "t2", name: "Night" },
      ],
    });
    const items = await Effect.runPromise(
      storage.listBackfillQueue({
        userId: "u1",
        limit: 10,
        offset: 20,
        includeCompleted: false,
      }),
    );
    expect(items).toEqual([
      {
        requestId: "q1",
        contentEntityId: "c1",
        contentType: "pdf",
        contentTitle: "Owls",
        ruleId: "r1",
        ruleName: "Birds, Night",
        overallStatus: "running",
        autoTaggingStatus: "skipped",
        error: "last",
        createdAt: "created",
        updatedAt: "updated",
        finishedAt: null,
      },
      expect.objectContaining({
        requestId: "q2",
        contentType: "web",
        contentTitle: "web content",
        ruleId: "",
        ruleName: "Auto-tag rule",
        overallStatus: "queued",
        autoTaggingStatus: "pending",
        error: "own",
      }),
    ]);
    const queries = takeQueries();
    expect(queries[0]).toMatchInlineSnapshot(
      `"content_processing_requests | select(id, content_entity_id, content_type, original_payload, overall_status, auto_tagging_status, auto_tagging_error, last_error_message, created_at, updated_at, auto_tagging_finished_at) | eq(source, auto-tagging-backfill) | eq(user_id, u1) | order(updated_at, {"ascending":false}) | range(20, 29) | limit(10) | neq(overall_status, completed) | abortSignal({})"`,
    );
    expect(queries).toContain(
      'content_entities | select(id, type, metadata) | in(id, ["c1","gone"]) | abortSignal({})',
    );
    // A disabled rule still gives its name.
    expect(
      queries.find((query) => query.startsWith("user_auto_tagging_rules")),
    ).not.toContain("enabled");

    await Effect.runPromise(
      storage.listBackfillQueue({
        userId: "u1",
        limit: 10,
        offset: 0,
        includeCompleted: true,
      }),
    );
    expect(takeQueries()[0]).not.toContain("neq");
  });

  it("finds unfinished backfills and their items, page by page", async () => {
    const answerPage = (query: RecordedQuery) =>
      callArgs(query, "gt").length > 0
        ? [{ id: "last", created_at: "2026-04-01", batch_id: "b2" }]
        : Array.from({ length: 1000 }, (_, index) => ({
            id: `q${index}`,
            created_at: "2026-04-02",
            batch_id: "b1",
          }));
    const { storage, takeQueries } = storageWith({
      content_processing_requests: answerPage,
    });

    expect(
      await Effect.runPromise(
        storage.listUnfinishedBackfills({ updatedSince: "2026-04-01" }),
      ),
    ).toEqual(["b1", "b2"]);
    expect(takeQueries()).toEqual([
      'content_processing_requests | select(id, created_at, batch_id:original_payload->>batch_id) | eq(source, auto-tagging-backfill) | in(overall_status, ["queued","running"]) | gte(updated_at, 2026-04-01) | order(id, {"ascending":true}) | limit(1000) | abortSignal({})',
      'content_processing_requests | select(id, created_at, batch_id:original_payload->>batch_id) | eq(source, auto-tagging-backfill) | in(overall_status, ["queued","running"]) | gte(updated_at, 2026-04-01) | gt(id, q999) | order(id, {"ascending":true}) | limit(1000) | abortSignal({})',
    ]);

    const requestIds = await Effect.runPromise(
      storage.listUnfinishedBackfillRequestIds({
        batchId: "b1",
      }),
    );
    expect(requestIds).toHaveLength(1001);
    expect(requestIds[0]).toBe("last");
    expect(takeQueries()[0]).toContain(
      "filter(original_payload->>batch_id, eq, b1)",
    );
  });

  it("fails only the items of a backfill that no worker took", async () => {
    const { storage, takeQueries } = storageWith({});
    await Effect.runPromise(
      storage.failQueuedBackfillRows({ batchId: "b1", message: "away" }),
    );
    const [query] = takeQueries();
    expect(query).toContain('"auto_tagging_error":"away"');
    expect(query).toContain(
      "eq(source, auto-tagging-backfill) | eq(overall_status, queued) | filter(original_payload->>batch_id, eq, b1)",
    );
  });

  it("reads failures page by page, and outcomes by content", async () => {
    const row = (index: number) => ({
      id: `row${index}`,
      content_entity_id: index === 1 ? null : `c${index}`,
      source: "save",
      overall_status: "failed",
      auto_tagging_status: "failed",
      auto_tagging_error: "down",
      auto_tagging_finished_at: index === 0 ? null : "finished",
      updated_at: "updated",
      connection_unavailable: index === 0 ? { at: 1 } : null,
    });
    const failures = storageWith({
      content_processing_requests: pages(1, row),
    });
    const failed = await failures.storage.listFailedAutoTaggingRows({
      userId: "u1",
    });
    expect(failed).toHaveLength(1000);
    expect(failed.slice(0, 2)).toEqual([
      {
        contentEntityId: "c0",
        error: "down",
        connectionUnavailable: true,
        finishedAt: "updated",
      },
      {
        contentEntityId: "c2",
        error: "down",
        connectionUnavailable: false,
        finishedAt: "finished",
      },
    ]);
    expect(failures.takeQueries()).toMatchInlineSnapshot(`
      [
        "content_processing_requests | select(content_entity_id, auto_tagging_error, auto_tagging_finished_at, updated_at, connection_unavailable:result_payload->aiConnectionUnavailable->auto_tagging) | eq(user_id, u1) | eq(auto_tagging_status, failed) | not(content_entity_id, is, null) | order(created_at, {"ascending":true}) | range(0, 999)",
        "content_processing_requests | select(content_entity_id, auto_tagging_error, auto_tagging_finished_at, updated_at, connection_unavailable:result_payload->aiConnectionUnavailable->auto_tagging) | eq(user_id, u1) | eq(auto_tagging_status, failed) | not(content_entity_id, is, null) | order(created_at, {"ascending":true}) | range(1000, 1999)",
      ]
    `);

    const outcomes = storageWith({ content_processing_requests: [row(0)] });
    expect(
      await Effect.runPromise(
        outcomes.storage.listAutoTaggingOutcomeRows({
          userId: "u1",
          contentEntityIds: ["c0"],
        }),
      ),
    ).toEqual([
      {
        contentEntityId: "c0",
        source: "save",
        overallStatus: "failed",
        autoTaggingStatus: "failed",
        error: "down",
        connectionUnavailable: true,
        finishedAt: "updated",
      },
    ]);
    expect(outcomes.takeQueries()).toMatchInlineSnapshot(`
      [
        "content_processing_requests | select(id, content_entity_id, source, overall_status, auto_tagging_status, auto_tagging_error, auto_tagging_finished_at, updated_at, connection_unavailable:result_payload->aiConnectionUnavailable->auto_tagging) | eq(user_id, u1) | in(content_entity_id, ["c0"]) | gt(id, 00000000-0000-0000-0000-000000000000) | order(id) | limit(1000) | abortSignal({})",
        "content_processing_requests | select(id, content_entity_id, source, overall_status, auto_tagging_status, auto_tagging_error, auto_tagging_finished_at, updated_at, connection_unavailable:result_payload->aiConnectionUnavailable->auto_tagging) | eq(user_id, u1) | in(content_entity_id, ["c0"]) | gt(id, row0) | order(id) | limit(1000) | abortSignal({})",
      ]
    `);
  });
});
