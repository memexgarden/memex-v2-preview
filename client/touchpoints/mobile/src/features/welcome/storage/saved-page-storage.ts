import {
  readStorage,
  type StorageReadOptions,
} from "@app/common/features/core/storage/storage-read";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";

export class SavedPageStorage {
  constructor(
    private readonly deps: { client: CommonDataClient; userId: string },
  ) {}

  async getProcessingRequest(id: string, read?: StorageReadOptions) {
    const { data, error } = await readStorage(read, () =>
      this.deps.client
        .from("content_processing_requests")
        .select("content_entity_id, fetch_status, fetch_error")
        .eq("id", id)
        .eq("user_id", this.deps.userId)
        .single(),
    );
    if (error) throw error;
    return data;
  }
}
