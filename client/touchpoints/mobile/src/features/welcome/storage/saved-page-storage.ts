import { Effect } from "effect";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";

export class SavedPageStorage {
  constructor(
    private readonly deps: { client: CommonDataClient; userId: string },
  ) {}

  getProcessingRequest(id: string) {
    return Effect.gen({ self: this }, function* () {
      const { data, error } = yield* Effect.promise((signal) =>
        this.deps.client
          .from("content_processing_requests")
          .select("content_entity_id, fetch_status, fetch_error")
          .eq("id", id)
          .eq("user_id", this.deps.userId)
          .abortSignal(signal)
          .single(),
      );
      if (error) return yield* Effect.die(error);
      return data;
    });
  }
}
