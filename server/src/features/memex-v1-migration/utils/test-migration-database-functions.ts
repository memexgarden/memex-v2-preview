export type TestRow = Record<string, unknown>;
type ReadRows = (table: string) => TestRow[];
type DatabaseFunction = (
  rows: ReadRows,
  input: TestRow,
) => { data: unknown; status?: number };

const LEASE_LOST = {
  data: {
    code: "P0001",
    message: "Migration worker lease is no longer active",
  },
  status: 400,
};

function hasLease(rows: ReadRows, runId: unknown, workerId: unknown): boolean {
  return rows("user_data_migration_runs").some(
    (run) =>
      run.id === runId &&
      run.lease_owner === workerId &&
      String(run.lease_expires_at) > new Date().toISOString() &&
      run.stage !== "paused",
  );
}

function saveLibraryEntry(rows: ReadRows, input: TestRow): TestRow {
  const existing = rows("user_content_entities").find(
    (row) =>
      row.user_id === input.p_user_id &&
      row.content_id === input.p_content_entity_id,
  );
  if (existing) return { library_id: existing.id, is_new: false };
  rows("user_content_entities").push({
    id: input.p_user_library_id,
    user_id: input.p_user_id,
    content_id: input.p_content_entity_id,
    created_at: input.p_created_at ?? new Date().toISOString(),
  });
  return { library_id: input.p_user_library_id, is_new: true };
}

/**
 * The effects of the database functions that the worker and its saves call. A
 * key is the camelCase name of the function.
 */
export const databaseFunctions: Record<string, DatabaseFunction> = {
  claimUserDataMigrationRuns(rows, input) {
    const now = new Date().toISOString();
    const claimed = rows("user_data_migration_runs")
      .filter(
        (run) =>
          ["queued", "running"].includes(String(run.status)) &&
          String(run.next_attempt_at ?? "") <= now &&
          String(run.lease_expires_at ?? "") <= now,
      )
      .slice(0, Number(input.p_limit));
    for (const run of claimed)
      Object.assign(run, {
        lease_owner: input.p_lease_owner,
        lease_expires_at: new Date(Date.now() + 600_000).toISOString(),
      });
    return { data: claimed };
  },

  seedMigrationProcessingRequests(rows, input) {
    const requests = rows("content_processing_requests");
    for (const seed of input.p_requests as TestRow[]) {
      if (
        input.p_worker_id &&
        !hasLease(rows, seed.migration_run_id, input.p_worker_id)
      )
        return LEASE_LOST;
      const existing = requests.find(
        (row) =>
          row.parent_request_id == null &&
          row.migration_run_id === seed.migration_run_id &&
          row.migration_item_id === seed.migration_item_id,
      );
      if (!existing)
        requests.push({
          created_at: new Date().toISOString(),
          result_payload: {},
          ...seed,
        });
      else if (existing.overall_status !== "completed")
        existing.original_payload = seed.original_payload;
    }
    return { data: null, status: 204 };
  },

  checkpointMigrationProcessingRequests(rows, input) {
    if (input.p_worker_id && !hasLease(rows, input.p_run_id, input.p_worker_id))
      return LEASE_LOST;
    for (const checkpoint of input.p_checkpoints as TestRow[]) {
      const row = rows("content_processing_requests").find(
        (request) => request.id === checkpoint.id,
      );
      if (!row) continue;
      row.migration_completed_at = checkpoint.completedAt;
      row.migration_error = checkpoint.error;
      if (checkpoint.resolvedContentId)
        row.result_payload = {
          ...(row.result_payload as TestRow),
          resolvedContentId: checkpoint.resolvedContentId,
        };
    }
    return { data: null, status: 204 };
  },

  getMigrationProcessingSummary(rows, input) {
    const latest = new Map(
      rows("content_processing_requests")
        .filter((row) => row.migration_run_id === input.p_run_id)
        .map((row) => [row.migration_item_id, row]),
    );
    const kinds = new Map<unknown, Record<string, number>>();
    for (const row of latest.values()) {
      const counts = kinds.get(row.migration_item_kind) ?? {
        total: 0,
        completed: 0,
        failed: 0,
        pending: 0,
      };
      kinds.set(row.migration_item_kind, counts);
      counts.total += 1;
      if (row.migration_error || row.overall_status === "failed")
        counts.failed += 1;
      else if (
        row.overall_status === "completed" &&
        (row.migration_completed_at || row.migration_item_kind === "content")
      )
        counts.completed += 1;
      else counts.pending += 1;
    }
    return {
      data: [...kinds].map(([item_kind, counts]) => ({ item_kind, ...counts })),
    };
  },

  memexUpdateContentProcessingRequest(rows, input) {
    const row = rows("content_processing_requests").find(
      (request) => request.id === input.p_request_id,
    );
    if (!row) return { data: false };
    const patch = { ...(input.p_patch as TestRow) };
    if (input.p_keep_failed_status && row.overall_status === "failed")
      for (const key of [
        "current_stage",
        "overall_status",
        "last_error_stage",
        "last_error_message",
      ])
        delete patch[key];
    Object.assign(row, patch);
    row.result_payload = {
      ...(row.result_payload as TestRow),
      ...(input.p_result_patch as TestRow | null),
    };
    if (input.p_reconcile && row.overall_status !== "failed") {
      const stages = ["fetch", "enrichment", "indexing", "auto_tagging"];
      const find = (status: string) =>
        stages.find(
          (stage) => (row[`${stage}_status`] ?? "pending") === status,
        );
      const active = find("running") ?? find("pending");
      row.current_stage = active ?? "completed";
      row.overall_status = active
        ? "running"
        : find("failed")
          ? "failed"
          : "completed";
    }
    return { data: true };
  },

  getContentEntities(rows, input) {
    const ids = (input.p_entity_ids ?? []) as unknown[];
    const owned = rows("user_content_entities").filter(
      (row) =>
        row.user_id === input.p_user_id &&
        (ids.length === 0 || ids.includes(row.content_id)),
    );
    return {
      data: owned.flatMap((library) =>
        rows("content_entities")
          .filter((entity) => entity.id === library.content_id)
          .map((entity) => ({
            payload: {
              ...(entity.metadata as TestRow),
              id: entity.id,
              type: entity.type,
              user_library_id: library.id,
            },
          })),
      ),
    };
  },

  memexReplaceContentRelationshipTarget(rows, input) {
    const relationships = rows("content_entities_relationships");
    const existing = relationships.find(
      (row) =>
        row.source_id === input.p_source_id &&
        row.relationship_type === input.p_relationship_type,
    );
    if (existing) existing.target_id = input.p_target_id;
    else
      relationships.push({
        source_id: input.p_source_id,
        target_id: input.p_target_id,
        relationship_type: input.p_relationship_type,
      });
    return { data: null, status: 204 };
  },

  getAccessibleContentEntityTags(rows, input) {
    return {
      data: (input.p_content_entity_ids as string[]).map((id) => ({
        content_entity_id: id,
        tag_ids: rows("user_content_entity_tags")
          .filter(
            (row) =>
              row.user_id === input.p_user_id && row.content_entity_id === id,
          )
          .map((row) => row.tag_id),
        tag_ratings: {},
      })),
    };
  },

  memexSaveUserLibraryEntry(rows, input) {
    return { data: [saveLibraryEntry(rows, input)] };
  },

  memexDeleteUserLibraryLinks(rows, input) {
    const removed = input.p_content_ids as unknown[];
    const library = rows("user_content_entities");
    for (let index = library.length - 1; index >= 0; index -= 1)
      if (
        library[index].user_id === input.p_user_id &&
        removed.includes(library[index].content_id)
      )
        library.splice(index, 1);
    return { data: null, status: 204 };
  },

  memexWriteContentEntityMetadata(rows, input) {
    const entity = rows("content_entities").find(
      (row) => row.id === input.p_content_entity_id,
    );
    if (entity) entity.metadata = input.p_metadata;
    return { data: null, status: 204 };
  },

  saveAnnotationWithRelationships(rows, input) {
    const saveEntity = (id: unknown, type: string, metadata: unknown) => {
      const existing = rows("content_entities").find((row) => row.id === id);
      if (existing) existing.metadata = metadata;
      else
        rows("content_entities").push({
          id,
          type,
          metadata,
          user_id: input.p_user_id,
          created_at: new Date().toISOString(),
        });
      saveLibraryEntry(rows, {
        p_user_id: input.p_user_id,
        p_content_entity_id: id,
        p_user_library_id: id,
      });
    };
    const relate = (source: unknown, target: unknown, type: unknown) => {
      const relationships = rows("content_entities_relationships");
      if (
        !relationships.some(
          (row) =>
            row.source_id === source &&
            row.target_id === target &&
            row.relationship_type === type,
        )
      )
        relationships.push({
          source_id: source,
          target_id: target,
          relationship_type: type,
        });
    };
    saveEntity(
      input.p_annotation_id,
      "annotation",
      input.p_annotation_metadata,
    );
    for (const selector of input.p_new_selectors as TestRow[]) {
      saveEntity(selector.id, "selector", selector.metadata);
      if (selector.target_content_id)
        relate(selector.id, selector.target_content_id, "selector");
      relate(input.p_annotation_id, selector.id, "reference");
    }
    for (const relationship of input.p_relationships as TestRow[])
      relate(
        input.p_annotation_id,
        relationship.target_content_id,
        relationship.relationship_type,
      );
    for (const tagId of (input.p_tag_ids ?? []) as string[])
      rows("user_content_entity_tags").push({
        user_id: input.p_user_id,
        content_entity_id: input.p_annotation_id,
        tag_id: tagId,
      });
    return { data: null, status: 204 };
  },
};
