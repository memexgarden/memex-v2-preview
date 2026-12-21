import type { MemexAuthTokens } from '@app/common/features/auth'

export type McpAppConnection = {
    parentOrigin: string
    nonce: string
}

export interface MemexAuthUser {
    id: string
    email?: string | null
    is_anonymous?: boolean
    created_at?: string
    app_metadata?: { provider?: unknown }
    user_metadata?: {
        full_name?: string
        name?: string
        display_name?: string
        avatar_url?: string
        picture?: string
    }
}

export type { MemexAuthTokens } from '@app/common/features/auth'

export interface MemexAuthSession extends MemexAuthTokens {
    expires_at: number
    expires_in: number
    token_type: string
    user: MemexAuthUser
}

export interface MemexAuthSessionClient {
    restoreSession(tokens: MemexAuthTokens): Promise<MemexAuthSession>
    getSession(): Promise<MemexAuthSession | null>
    subscribe(listener: (session: MemexAuthSession | null) => void): () => void
}
