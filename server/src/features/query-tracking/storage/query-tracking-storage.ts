import type { Json } from '@app/common/storage/database.types'
import type { BackendDatabaseClient } from '../../../types/database'

export type UserQueryEventStorageInput =
    | {
          user_id: string
          query: string
          type: 'chat-ai'
          chat_thread_content_entity_id: string
      }
    | {
          user_id: string
          query: string
          type: 'search-ai' | 'search-fts'
          applied_filters: Json
          search_result_count: number
          search_result_content_entities: Json
          /** The client's id of the search action (UUID). */
          search_request_id?: string
      }

export interface QueryTrackingStorageInterface {
    createUserQueryEvent(input: UserQueryEventStorageInput): Promise<string>
}

export class QueryTrackingStorage implements QueryTrackingStorageInterface {
    constructor(private readonly db: BackendDatabaseClient) {}

    async createUserQueryEvent(
        input: UserQueryEventStorageInput,
    ): Promise<string> {
        const { data, error } = await this.db
            .from('user_query_events')
            .insert(input)
            .select('id')
            .single()

        if (error) {
            throw error
        }

        return data.id
    }
}
