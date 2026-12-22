import type { BackendDatabaseClient } from "../../core/database/database";
import type { StorageQuotaRequest } from "../types";

export class StorageQuotaStorage {
  constructor(private readonly deps: { db: BackendDatabaseClient }) {}

  async apply(request: StorageQuotaRequest) {
    const { data, error } = await this.deps.db.rpc("memex_storage_quota", {
      p_request: request,
    });
    if (error) throw error;
    return data;
  }
}
