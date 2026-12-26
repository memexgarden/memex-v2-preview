import { Effect } from "effect";
import type { BackendDatabaseClient } from "../../core/database/database";
import { attempt } from "../../core/utils/attempt";
import {
  SAVE_CONTENT_BULK_IMPORT_ITEM_SOURCE,
  SAVE_CONTENT_BULK_IMPORT_SOURCE,
} from "../../page-interactions/types";

const PAGE_SIZE = 1000;

export interface SaveContentBulkImportStorageInterface {
  /** The imports with an unfinished item that changed since the given time. */
  listUnfinishedImports(updatedSince: string): Effect.Effect<string[], unknown>;
  /** The unfinished items of one import, oldest first. */
  listUnfinishedItems(
    parentRequestId: string,
  ): Effect.Effect<string[], unknown>;
  /** The unfinished items that did not change since then, oldest first. */
  listOldItems(
    params: OldRowsQuery,
  ): Effect.Effect<Omit<UnfinishedItemRow, "created_at">[], unknown>;
  /** The unfinished imports that did not change since then, oldest first. */
  listOldImports(params: OldRowsQuery): Effect.Effect<string[], unknown>;
}

type OldRowsQuery = { updatedBefore: string; limit: number };

type UnfinishedItemRow = {
  id: string;
  created_at: string;
  parent_request_id: string | null;
};

export class SaveContentBulkImportStorage implements SaveContentBulkImportStorageInterface {
  constructor(private readonly deps: { db: BackendDatabaseClient }) {}

  listUnfinishedImports(
    updatedSince: string,
  ): Effect.Effect<string[], unknown> {
    return this.listUnfinishedRows({ updatedSince }).pipe(
      Effect.map((rows) => [
        ...new Set(rows.flatMap((row) => row.parent_request_id ?? [])),
      ]),
    );
  }

  listUnfinishedItems(
    parentRequestId: string,
  ): Effect.Effect<string[], unknown> {
    return this.listUnfinishedRows({ parentRequestId }).pipe(
      Effect.map((rows) =>
        rows
          .toSorted((left, right) =>
            left.created_at.localeCompare(right.created_at),
          )
          .map((row) => row.id),
      ),
    );
  }

  listOldItems(params: OldRowsQuery) {
    return attempt(async (signal) => {
      const { data, error } = await this.selectOldRows(params)
        .eq("source", SAVE_CONTENT_BULK_IMPORT_ITEM_SOURCE)
        .in("fetch_status", ["pending", "running"])
        .abortSignal(signal);
      if (error) throw error;
      return data;
    });
  }

  listOldImports(params: OldRowsQuery): Effect.Effect<string[], unknown> {
    return attempt(async (signal) => {
      const { data, error } = await this.selectOldRows(params)
        .eq("source", SAVE_CONTENT_BULK_IMPORT_SOURCE)
        .abortSignal(signal);
      if (error) throw error;
      return data.map(({ id }) => id);
    });
  }

  private selectOldRows({ updatedBefore, limit }: OldRowsQuery) {
    return this.deps.db
      .from("content_processing_requests")
      .select("id,parent_request_id")
      .in("overall_status", ["queued", "running"])
      .lt("updated_at", updatedBefore)
      .order("updated_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(limit);
  }

  // An item whose fetch ended is finished for its import. The save pipeline
  // owns the stages after it.
  private listUnfinishedRows(filter: {
    parentRequestId?: string;
    updatedSince?: string;
  }): Effect.Effect<UnfinishedItemRow[], unknown> {
    return Effect.tryPromise({
      try: async (signal) => {
        const rows: UnfinishedItemRow[] = [];
        while (true) {
          let query = this.deps.db
            .from("content_processing_requests")
            .select("id,created_at,parent_request_id")
            .eq("source", SAVE_CONTENT_BULK_IMPORT_ITEM_SOURCE)
            .in("overall_status", ["queued", "running"])
            .in("fetch_status", ["pending", "running"]);
          if (filter.parentRequestId) {
            query = query.eq("parent_request_id", filter.parentRequestId);
          }
          if (filter.updatedSince) {
            query = query.gte("updated_at", filter.updatedSince);
          }
          // Items finish while the pages load, so an offset would skip rows.
          const lastId = rows.at(-1)?.id;
          if (lastId) query = query.gt("id", lastId);
          const { data, error } = await query
            .order("id", { ascending: true })
            .limit(PAGE_SIZE)
            .abortSignal(signal);
          if (error) throw error;
          rows.push(...data);
          if (data.length < PAGE_SIZE) return rows;
        }
      },
      catch: (error) => error,
    });
  }
}
