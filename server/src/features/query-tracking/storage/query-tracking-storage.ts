import type { BackendDatabaseClient } from "../../core/database/database";
import type {
  UserQueryEventStorageInput,
  QueryTrackingStorageInterface,
} from "./types";

export class QueryTrackingStorage implements QueryTrackingStorageInterface {
  constructor(private readonly deps: { db: BackendDatabaseClient }) {}

  async createUserQueryEvent(
    input: UserQueryEventStorageInput,
  ): Promise<string> {
    const { data, error } = await this.deps.db
      .from("user_query_events")
      .insert(input)
      .select("id")
      .single();

    if (error) {
      throw error;
    }

    return data.id;
  }
}
