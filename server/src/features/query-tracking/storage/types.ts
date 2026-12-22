import type { Json } from "@app/common/features/core/database/database.types";

export interface QueryTrackingStorageInterface {
  createUserQueryEvent(input: UserQueryEventStorageInput): Promise<string>;
}

export type UserQueryEventStorageInput =
  | {
      user_id: string;
      query: string;
      type: "chat-ai";
      chat_thread_content_entity_id: string;
    }
  | {
      user_id: string;
      query: string;
      type: "search-ai" | "search-fts";
      applied_filters: Json;
      search_result_count: number;
      search_result_content_entities: Json;
      /** The client's id of the search action (UUID). */
      search_request_id?: string;
    };
