import type { Database } from '@app/common/storage/database.types'

export type McpOAuthAgentKind = 'codex' | 'claude' | 'grok' | 'other'
export type McpOAuthClientSource =
    | 'memex_codex_plugin'
    | 'memex_claude_plugin'
    | 'memex_grok_plugin'
    | 'other_mcp_client'

export type McpActiveClient = Pick<
    Database['public']['Tables']['mcp_oauth_clients']['Row'],
    'client_name' | 'redirect_uris' | 'metadata'
>

export interface McpActiveClientStorage {
    listActiveClientsForUser(userId: string): Promise<McpActiveClient[]>
}
