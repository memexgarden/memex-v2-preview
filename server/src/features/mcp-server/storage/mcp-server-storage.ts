import type { SupabaseClient } from '@supabase/supabase-js'
import type { Json, Database } from '@app/common/storage/database.types'
import type { McpActiveClient, McpActiveClientStorage } from '../types'

type OAuthClientRow = Database['public']['Tables']['mcp_oauth_clients']['Row']
type OAuthAuthorizationCodeRow =
    Database['public']['Tables']['mcp_oauth_authorization_codes']['Row']
type OAuthAccessTokenRow =
    Database['public']['Tables']['mcp_oauth_access_tokens']['Row']
type OAuthRefreshTokenRow =
    Database['public']['Tables']['mcp_oauth_refresh_tokens']['Row']
type OAuthConsentRow = Database['public']['Tables']['mcp_oauth_consents']['Row']
type RuntimeMcpTokenRow =
    Database['public']['Tables']['ai_runtime_mcp_tokens']['Row']

type RefreshTokenRotation = {
    currentTokenHash: string
    clientId: string
    resource: string
    accessTokenHash: string
    accessTokenExpiresAt: string
    replacementTokenHash: string
    replacementTokenExpiresAt: string
}

export interface McpServerStorageInterface {
    createClient(
        client: Pick<
            OAuthClientRow,
            | 'client_id'
            | 'client_name'
            | 'redirect_uris'
            | 'grant_types'
            | 'response_types'
            | 'token_endpoint_auth_method'
            | 'scope'
            | 'metadata'
        >,
    ): Promise<OAuthClientRow>
    getClientByClientId(clientId: string): Promise<OAuthClientRow | null>
    upsertConsent(
        consent: Pick<
            OAuthConsentRow,
            'client_id' | 'user_id' | 'resource' | 'scope'
        >,
    ): Promise<void>
    getConsent(
        params: Pick<OAuthConsentRow, 'client_id' | 'user_id' | 'resource'>,
    ): Promise<OAuthConsentRow | null>
    createAuthorizationCode(
        code: Pick<
            OAuthAuthorizationCodeRow,
            | 'code_hash'
            | 'client_id'
            | 'user_id'
            | 'redirect_uri'
            | 'resource'
            | 'scope'
            | 'code_challenge'
            | 'code_challenge_method'
            | 'expires_at'
        >,
    ): Promise<void>
    getUnusedAuthorizationCode(
        codeHash: string,
    ): Promise<OAuthAuthorizationCodeRow | null>
    consumeAuthorizationCode(
        codeHash: string,
    ): Promise<OAuthAuthorizationCodeRow | null>
    createAccessToken(
        token: Pick<
            OAuthAccessTokenRow,
            | 'token_hash'
            | 'family_id'
            | 'client_id'
            | 'user_id'
            | 'resource'
            | 'scope'
            | 'expires_at'
        >,
    ): Promise<void>
    getAccessTokenByHash(tokenHash: string): Promise<OAuthAccessTokenRow | null>
    createRefreshToken(
        token: Pick<
            OAuthRefreshTokenRow,
            | 'token_hash'
            | 'family_id'
            | 'client_id'
            | 'user_id'
            | 'resource'
            | 'scope'
            | 'expires_at'
        >,
    ): Promise<void>
    getRefreshTokenByHash(
        tokenHash: string,
    ): Promise<OAuthRefreshTokenRow | null>
    rotateRefreshToken(params: RefreshTokenRotation): Promise<string | null>
    revokeAccessToken(tokenHash: string): Promise<void>
    revokeRefreshToken(tokenHash: string): Promise<void>
    updateClientMetadata(clientId: string, metadata: Json): Promise<void>
    getRuntimeMcpTokenByHash(
        tokenHash: string,
    ): Promise<Pick<
        RuntimeMcpTokenRow,
        'execution_id' | 'user_id' | 'scopes' | 'expires_at' | 'revoked_at'
    > | null>
}

export class McpServerStorage
    implements McpServerStorageInterface, McpActiveClientStorage
{
    constructor(private readonly db: SupabaseClient<Database>) {}

    async createClient(
        client: Pick<
            OAuthClientRow,
            | 'client_id'
            | 'client_name'
            | 'redirect_uris'
            | 'grant_types'
            | 'response_types'
            | 'token_endpoint_auth_method'
            | 'scope'
            | 'metadata'
        >,
    ): Promise<OAuthClientRow> {
        const { data, error } = await this.db
            .from('mcp_oauth_clients')
            .insert({
                ...client,
                updated_at: new Date().toISOString(),
            })
            .select('*')
            .single()

        if (error) {
            throw error
        }

        return data
    }

    async getClientByClientId(
        clientId: string,
    ): Promise<OAuthClientRow | null> {
        const { data, error } = await this.db
            .from('mcp_oauth_clients')
            .select('*')
            .eq('client_id', clientId)
            .maybeSingle()

        if (error) {
            throw error
        }

        return data
    }

    async upsertConsent(
        consent: Pick<
            OAuthConsentRow,
            'client_id' | 'user_id' | 'resource' | 'scope'
        >,
    ): Promise<void> {
        const { error } = await this.db.from('mcp_oauth_consents').upsert({
            ...consent,
            granted_at: new Date().toISOString(),
        })

        if (error) {
            throw error
        }
    }

    async getConsent(
        params: Pick<OAuthConsentRow, 'client_id' | 'user_id' | 'resource'>,
    ): Promise<OAuthConsentRow | null> {
        const { data, error } = await this.db
            .from('mcp_oauth_consents')
            .select('*')
            .eq('client_id', params.client_id)
            .eq('user_id', params.user_id)
            .eq('resource', params.resource)
            .maybeSingle()

        if (error) {
            throw error
        }

        return data
    }

    async createAuthorizationCode(
        code: Pick<
            OAuthAuthorizationCodeRow,
            | 'code_hash'
            | 'client_id'
            | 'user_id'
            | 'redirect_uri'
            | 'resource'
            | 'scope'
            | 'code_challenge'
            | 'code_challenge_method'
            | 'expires_at'
        >,
    ): Promise<void> {
        const { error } = await this.db
            .from('mcp_oauth_authorization_codes')
            .insert(code)

        if (error) {
            throw error
        }
    }

    async getUnusedAuthorizationCode(
        codeHash: string,
    ): Promise<OAuthAuthorizationCodeRow | null> {
        const { data, error } = await this.db
            .from('mcp_oauth_authorization_codes')
            .select('*')
            .eq('code_hash', codeHash)
            .is('consumed_at', null)
            .maybeSingle()

        if (error) {
            throw error
        }
        return data
    }

    async consumeAuthorizationCode(
        codeHash: string,
    ): Promise<OAuthAuthorizationCodeRow | null> {
        const consumedAt = new Date().toISOString()
        const { data, error } = await this.db
            .from('mcp_oauth_authorization_codes')
            .update({ consumed_at: consumedAt })
            .eq('code_hash', codeHash)
            .is('consumed_at', null)
            .gt('expires_at', consumedAt)
            .select('*')
            .maybeSingle()

        if (error) {
            throw error
        }

        if (!data) {
            return null
        }

        return data
    }

    async createAccessToken(
        token: Pick<
            OAuthAccessTokenRow,
            | 'token_hash'
            | 'family_id'
            | 'client_id'
            | 'user_id'
            | 'resource'
            | 'scope'
            | 'expires_at'
        >,
    ): Promise<void> {
        const { error } = await this.db
            .from('mcp_oauth_access_tokens')
            .insert(token)

        if (error) {
            throw error
        }
    }

    async getAccessTokenByHash(
        tokenHash: string,
    ): Promise<OAuthAccessTokenRow | null> {
        const { data, error } = await this.db
            .from('mcp_oauth_access_tokens')
            .select('*')
            .eq('token_hash', tokenHash)
            .maybeSingle()

        if (error) {
            throw error
        }

        return data
    }

    async createRefreshToken(
        token: Pick<
            OAuthRefreshTokenRow,
            | 'token_hash'
            | 'family_id'
            | 'client_id'
            | 'user_id'
            | 'resource'
            | 'scope'
            | 'expires_at'
        >,
    ): Promise<void> {
        const { error } = await this.db
            .from('mcp_oauth_refresh_tokens')
            .insert(token)

        if (error) {
            throw error
        }
    }

    async getRefreshTokenByHash(
        tokenHash: string,
    ): Promise<OAuthRefreshTokenRow | null> {
        const { data, error } = await this.db
            .from('mcp_oauth_refresh_tokens')
            .select('*')
            .eq('token_hash', tokenHash)
            .maybeSingle()

        if (error) {
            throw error
        }

        return data
    }

    async rotateRefreshToken(
        params: RefreshTokenRotation,
    ): Promise<string | null> {
        const { data, error } = await this.db.rpc(
            'rotate_mcp_oauth_refresh_token',
            {
                p_current_token_hash: params.currentTokenHash,
                p_client_id: params.clientId,
                p_resource: params.resource,
                p_access_token_hash: params.accessTokenHash,
                p_access_token_expires_at: params.accessTokenExpiresAt,
                p_refresh_token_hash: params.replacementTokenHash,
                p_refresh_token_expires_at: params.replacementTokenExpiresAt,
            },
        )
        if (error) {
            throw error
        }
        return data
    }

    async revokeAccessToken(tokenHash: string): Promise<void> {
        const { error } = await this.db
            .from('mcp_oauth_access_tokens')
            .update({ revoked_at: new Date().toISOString() })
            .eq('token_hash', tokenHash)
            .is('revoked_at', null)

        if (error) {
            throw error
        }
    }

    async revokeRefreshToken(tokenHash: string): Promise<void> {
        const { error } = await this.db
            .from('mcp_oauth_refresh_tokens')
            .update({ revoked_at: new Date().toISOString() })
            .eq('token_hash', tokenHash)
            .is('revoked_at', null)

        if (error) {
            throw error
        }
    }

    async updateClientMetadata(
        clientId: string,
        metadata: Json,
    ): Promise<void> {
        const { error } = await this.db
            .from('mcp_oauth_clients')
            .update({
                metadata,
                updated_at: new Date().toISOString(),
            })
            .eq('client_id', clientId)

        if (error) {
            throw error
        }
    }

    async listActiveClientsForUser(userId: string): Promise<McpActiveClient[]> {
        const { data: tokens, error: tokensError } = await this.db
            .from('mcp_oauth_refresh_tokens')
            .select('client_id')
            .eq('user_id', userId)
            .is('revoked_at', null)
            .is('rotated_at', null)
            .gte('expires_at', new Date().toISOString())

        if (tokensError) {
            throw tokensError
        }

        const clientIds = [...new Set((tokens ?? []).map((t) => t.client_id))]
        if (clientIds.length === 0) {
            return []
        }

        const { data: clients, error: clientsError } = await this.db
            .from('mcp_oauth_clients')
            .select('client_name, redirect_uris, metadata')
            .in('client_id', clientIds)

        if (clientsError) {
            throw clientsError
        }

        return clients ?? []
    }

    async getRuntimeMcpTokenByHash(
        tokenHash: string,
    ): Promise<Pick<
        RuntimeMcpTokenRow,
        'execution_id' | 'user_id' | 'scopes' | 'expires_at' | 'revoked_at'
    > | null> {
        const { data, error } = await this.db
            .rpc('get_active_runtime_mcp_token', { p_token_hash: tokenHash })
            .maybeSingle()

        if (error) {
            throw error
        }

        return data
    }
}
