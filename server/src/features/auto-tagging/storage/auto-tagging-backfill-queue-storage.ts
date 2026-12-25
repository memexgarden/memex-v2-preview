import { Effect } from "effect";
import type { BackendDatabaseClient } from "../../core/database/database";
import {
  READ_PAGE_SIZE,
  readAllRowsEffect,
  readPostgrestEffect,
} from "../../core/storage/backend-read-query";
import { attemptWrite } from "../../core/utils/attempt";
import type {
  AutoTaggingBackfillQueueItem,
  AutoTaggingBackfillTarget,
} from "@app/common/features/auto-tagging/types";
import type { CommonJson } from "@app/common/features/core/database/database-client-types";
import {
  toCommonJson,
  normalizeStringIds,
  chunkArray,
  BACKFILL_PAGE_SIZE,
  BACKFILL_IN_FILTER_CHUNK_SIZE,
  BACKFILL_QUEUE_SOURCE,
  BACKFILL_RECOVERY_WINDOW_MS,
} from "../utils/auto-tagging-storage-helpers";
import {
  getPayloadRuleId,
  toQueueOverallStatus,
  toQueueStageStatus,
} from "../utils/backfill-row-mappers";
import type {
  AutoTaggingBackfillCandidate,
  AutoTaggingFailedStageRow,
  AutoTaggingOutcomeRow,
  AutoTaggingBackfillQueueUpsertResult,
} from "./types";
import { getContentRowsById } from "./auto-tagging-content-storage";
import { getRulesByIdsForUser } from "./auto-tagging-rule-storage";

export function upsertBackfillQueueRows(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    ruleId: string;
    target: AutoTaggingBackfillTarget;
    batchId: string;
    candidates: AutoTaggingBackfillCandidate[];
  },
): Effect.Effect<AutoTaggingBackfillQueueUpsertResult, unknown> {
  return Effect.gen(function* () {
    if (params.candidates.length === 0) {
      return { queuedCount: 0, updatedCount: 0 };
    }

    const existingRequestIdsByContentId = yield* listActiveBackfillRequestIds(
      db,
      {
        userId: params.userId,
        ruleId: params.ruleId,
        contentEntityIds: params.candidates.map(
          (candidate) => candidate.contentEntityId,
        ),
      },
    );
    const now = new Date().toISOString();
    // Recovery leaves older items alone, so a new request must take them over.
    const abandonedBefore = new Date(
      Date.now() - BACKFILL_RECOVERY_WINDOW_MS,
    ).toISOString();
    let updatedCount = 0;
    const rowsToInsert: Array<{
      source: string;
      user_id: string;
      content_entity_id: string;
      content_type: string;
      original_payload: CommonJson;
      result_payload: CommonJson;
      current_stage: string;
      overall_status: string;
      fetch_status: string;
      fetch_finished_at: string;
      enrichment_status: string;
      enrichment_finished_at: string;
      indexing_status: string;
      indexing_finished_at: string;
      auto_tagging_status: string;
      auto_tagging_attempts: number;
      auto_tagging_error: null;
      auto_tagging_started_at: null;
      auto_tagging_finished_at: null;
      last_error_stage: null;
      last_error_message: null;
    }> = [];

    for (const candidate of params.candidates) {
      const payload = {
        rule_id: params.ruleId,
        target: params.target,
        content_entity_id: candidate.contentEntityId,
        user_library_id: candidate.userLibraryId,
        batch_id: params.batchId,
      };
      const resultPayload = {
        autoTaggingBackfill: {
          ruleId: params.ruleId,
          batchId: params.batchId,
        },
      };
      const existingRequestId = existingRequestIdsByContentId.get(
        candidate.contentEntityId,
      );
      if (existingRequestId) {
        const row = yield* attemptWrite(async () => {
          const { data, error } = await db
            .from("content_processing_requests")
            .update({
              current_stage: "auto_tagging",
              overall_status: "queued",
              fetch_status: "skipped",
              fetch_finished_at: now,
              enrichment_status: "skipped",
              enrichment_finished_at: now,
              indexing_status: "skipped",
              indexing_finished_at: now,
              auto_tagging_status: "pending",
              auto_tagging_attempts: 0,
              auto_tagging_error: null,
              auto_tagging_started_at: null,
              auto_tagging_finished_at: null,
              last_error_stage: null,
              last_error_message: null,
              original_payload: toCommonJson(payload),
              result_payload: toCommonJson(resultPayload),
            })
            .eq("id", existingRequestId)
            .or(
              `and(overall_status.eq.queued,auto_tagging_status.eq.pending),and(overall_status.eq.running,updated_at.lt.${abandonedBefore})`,
            )
            .select("id")
            .maybeSingle();

          if (error) throw error;
          return data;
        });
        if (row) updatedCount += 1;
        continue;
      }

      rowsToInsert.push({
        source: BACKFILL_QUEUE_SOURCE,
        user_id: params.userId,
        content_entity_id: candidate.contentEntityId,
        content_type: candidate.contentType,
        original_payload: toCommonJson(payload),
        result_payload: toCommonJson(resultPayload),
        current_stage: "auto_tagging",
        overall_status: "queued",
        fetch_status: "skipped",
        fetch_finished_at: now,
        enrichment_status: "skipped",
        enrichment_finished_at: now,
        indexing_status: "skipped",
        indexing_finished_at: now,
        auto_tagging_status: "pending",
        auto_tagging_attempts: 0,
        auto_tagging_error: null,
        auto_tagging_started_at: null,
        auto_tagging_finished_at: null,
        last_error_stage: null,
        last_error_message: null,
      });
    }

    for (const chunk of chunkArray(rowsToInsert, BACKFILL_PAGE_SIZE)) {
      yield* attemptWrite(async () => {
        const { error } = await db
          .from("content_processing_requests")
          .insert(chunk);
        if (error) throw error;
      });
    }

    return {
      queuedCount: rowsToInsert.length,
      updatedCount,
    };
  });
}

export function listBackfillQueue(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    limit: number;
    offset: number;
    includeCompleted: boolean;
  },
): Effect.Effect<AutoTaggingBackfillQueueItem[], unknown> {
  return Effect.gen(function* () {
    let query = db
      .from("content_processing_requests")
      .select(
        "id, content_entity_id, content_type, original_payload, overall_status, auto_tagging_status, auto_tagging_error, last_error_message, created_at, updated_at, auto_tagging_finished_at",
      )
      .eq("source", BACKFILL_QUEUE_SOURCE)
      .eq("user_id", params.userId)
      .order("updated_at", { ascending: false })
      .range(params.offset, params.offset + params.limit - 1)
      .limit(params.limit);

    if (!params.includeCompleted) {
      query = query.neq("overall_status", "completed");
    }

    const data = yield* readPostgrestEffect((signal) =>
      query.abortSignal(signal),
    );

    const rows = data ?? [];
    const contentEntityIds = normalizeStringIds(
      rows
        .map((row) => row.content_entity_id)
        .filter((id): id is string => typeof id === "string"),
    );
    const ruleIds = normalizeStringIds(
      rows
        .map((row) => getPayloadRuleId(row.original_payload))
        .filter((id): id is string => typeof id === "string"),
    );
    const [contentRowsById, rulesById] = yield* Effect.all(
      [
        getContentRowsById(db, contentEntityIds),
        getRulesByIdsForUser(db, {
          userId: params.userId,
          ruleIds,
          enabledOnly: false,
        }),
      ],
      { concurrency: "unbounded" },
    );
    const ruleNamesById = new Map(
      rulesById.map((rule) => [
        rule.id,
        rule.add_tag_names.join(", ") || rule.tag_name,
      ]),
    );

    return rows.flatMap((row) => {
      if (!row.content_entity_id) {
        return [];
      }
      const contentRow = contentRowsById.get(row.content_entity_id);
      const ruleId = getPayloadRuleId(row.original_payload) ?? "";
      return [
        {
          requestId: row.id,
          contentEntityId: row.content_entity_id,
          contentType: row.content_type ?? contentRow?.type ?? null,
          contentTitle:
            contentRow?.contentTitle ??
            `${row.content_type ?? "Saved"} content`,
          ruleId,
          ruleName: ruleNamesById.get(ruleId) ?? "Auto-tag rule",
          overallStatus: toQueueOverallStatus(row.overall_status),
          autoTaggingStatus: toQueueStageStatus(row.auto_tagging_status),
          error: row.auto_tagging_error ?? row.last_error_message ?? null,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
          finishedAt: row.auto_tagging_finished_at,
        },
      ];
    });
  });
}

export function listFailedAutoTaggingRows(
  db: BackendDatabaseClient,
  params: {
    userId: string;
  },
): Effect.Effect<AutoTaggingFailedStageRow[], unknown> {
  return Effect.gen(function* () {
    const rows: AutoTaggingFailedStageRow[] = [];
    let lastId: string | undefined;
    while (true) {
      // Rows can leave the failed state between pages, so an offset would skip some.
      const page = yield* readPostgrestEffect((signal) => {
        const query = db
          .from("content_processing_requests")
          .select(
            "id, content_entity_id, auto_tagging_error, auto_tagging_finished_at, updated_at, connection_unavailable:result_payload->aiConnectionUnavailable->auto_tagging",
          )
          .eq("user_id", params.userId)
          .eq("auto_tagging_status", "failed")
          .not("content_entity_id", "is", null);
        return (lastId ? query.gt("id", lastId) : query)
          .order("id", { ascending: true })
          .limit(BACKFILL_PAGE_SIZE)
          .abortSignal(signal);
      });
      for (const row of page) {
        if (!row.content_entity_id) {
          continue;
        }
        rows.push({
          contentEntityId: row.content_entity_id,
          error: row.auto_tagging_error,
          connectionUnavailable: row.connection_unavailable != null,
          finishedAt: row.auto_tagging_finished_at ?? row.updated_at,
        });
      }
      if (page.length < BACKFILL_PAGE_SIZE) return rows;
      lastId = page.at(-1)?.id;
    }
  });
}

export function listAutoTaggingOutcomeRows(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    contentEntityIds: string[];
  },
): Effect.Effect<AutoTaggingOutcomeRow[], unknown> {
  return Effect.gen(function* () {
    const outcomes: AutoTaggingOutcomeRow[] = [];
    for (const chunk of chunkArray(
      normalizeStringIds(params.contentEntityIds),
      BACKFILL_IN_FILTER_CHUNK_SIZE,
    )) {
      const rows = yield* readAllRowsEffect(({ afterId, signal }) =>
        db
          .from("content_processing_requests")
          .select(
            "id, content_entity_id, source, overall_status, auto_tagging_status, auto_tagging_error, auto_tagging_finished_at, updated_at, connection_unavailable:result_payload->aiConnectionUnavailable->auto_tagging",
          )
          .eq("user_id", params.userId)
          .in("content_entity_id", chunk)
          .gt("id", afterId)
          .order("id")
          .limit(READ_PAGE_SIZE)
          .abortSignal(signal),
      );
      for (const row of rows) {
        if (!row.content_entity_id) {
          continue;
        }
        outcomes.push({
          contentEntityId: row.content_entity_id,
          source: row.source,
          overallStatus: row.overall_status,
          autoTaggingStatus: row.auto_tagging_status,
          error: row.auto_tagging_error,
          connectionUnavailable: row.connection_unavailable != null,
          finishedAt: row.auto_tagging_finished_at ?? row.updated_at,
        });
      }
    }
    return outcomes;
  });
}

function listActiveBackfillRequestIds(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    ruleId: string;
    contentEntityIds: string[];
  },
): Effect.Effect<Map<string, string>, unknown> {
  return Effect.gen(function* () {
    const requestIdsByContentId = new Map<string, string>();
    const contentEntityIds = normalizeStringIds(params.contentEntityIds);
    if (contentEntityIds.length === 0) {
      return requestIdsByContentId;
    }

    for (const chunk of chunkArray(
      contentEntityIds,
      BACKFILL_IN_FILTER_CHUNK_SIZE,
    )) {
      const data = yield* readPostgrestEffect((signal) =>
        db
          .from("content_processing_requests")
          .select("id, content_entity_id")
          .eq("source", BACKFILL_QUEUE_SOURCE)
          .eq("user_id", params.userId)
          .filter("original_payload->>rule_id", "eq", params.ruleId)
          .in("overall_status", ["queued", "running"])
          .in("content_entity_id", chunk)
          .order("created_at", { ascending: false })
          .abortSignal(signal),
      );

      for (const row of data ?? []) {
        if (!row.content_entity_id) {
          continue;
        }
        if (!requestIdsByContentId.has(row.content_entity_id)) {
          requestIdsByContentId.set(row.content_entity_id, row.id);
        }
      }
    }

    return requestIdsByContentId;
  });
}
