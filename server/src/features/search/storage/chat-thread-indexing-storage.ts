import { Effect } from "effect";
import type { BackendDatabaseClient } from "../../core/database/database";
import type { ChatThreadIndexingStorageInterface } from "./types";

const PAGE_SIZE = 500;

export class ChatThreadIndexingStorage implements ChatThreadIndexingStorageInterface {
  constructor(private readonly deps: { db: BackendDatabaseClient }) {}

  getThreadChangedAt(threadId: string): Effect.Effect<string | null, unknown> {
    return Effect.tryPromise({
      try: async (signal) => {
        const { data, error } = await this.deps.db
          .from("content_entities")
          .select("updated_at")
          .eq("id", threadId)
          .eq("type", "chatThread")
          .abortSignal(signal)
          .maybeSingle();
        if (error) throw error;
        return data?.updated_at ?? null;
      },
      catch: (error) => error,
    });
  }

  listThreadIdsChangedSince(
    changedSince: string,
  ): Effect.Effect<string[], unknown> {
    return Effect.tryPromise({
      try: async (signal) => {
        const threadIds = new Set<string>();
        for (let from = 0; ; from += PAGE_SIZE) {
          const { data, error } = await this.deps.db
            .from("content_entities")
            .select("id")
            .eq("type", "chatThread")
            .gte("updated_at", changedSince)
            .order("updated_at", { ascending: true })
            .order("id", { ascending: true })
            .range(from, from + PAGE_SIZE - 1)
            .abortSignal(signal);
          if (error) throw error;
          for (const row of data) threadIds.add(row.id);
          if (data.length < PAGE_SIZE) return [...threadIds];
        }
      },
      catch: (error) => error,
    });
  }
}
