import { Logic } from '@app/common/features/core/logic/logic'
import type { Json } from '@app/common/storage/database.types'
import type { BackendLogicProps } from '~/functions/types'
import type { McpOAuthAgentKind, McpOAuthClientSource } from '../types'

function isLoopbackRedirectUri(value: string): boolean {
    try {
        const url = new URL(value)
        return (
            url.hostname === 'localhost' ||
            url.hostname === '127.0.0.1' ||
            url.hostname === '0.0.0.0' ||
            url.hostname === '::1' ||
            url.hostname === '[::1]'
        )
    } catch {
        return false
    }
}

/**
 * True for a loopback address or a native app scheme. Only such clients are
 * identified by their self-chosen name.
 */
function isLocalRedirectUri(value: string): boolean {
    if (isLoopbackRedirectUri(value)) return true
    try {
        const { protocol } = new URL(value)
        return protocol !== 'https:' && protocol !== 'http:'
    } catch {
        return false
    }
}

function isClaudeRedirectUri(value: string): boolean {
    try {
        const hostname = new URL(value).hostname.toLowerCase()
        return hostname === 'claude.ai' || hostname === 'claude.com'
    } catch {
        return false
    }
}

export function inferMcpOAuthAgentKind(params: {
    clientName: string
    redirectUris: string[]
}): McpOAuthAgentKind {
    if (
        params.redirectUris.length > 0 &&
        params.redirectUris.every(isClaudeRedirectUri)
    ) {
        return 'claude'
    }
    if (
        params.redirectUris.length === 0 ||
        !params.redirectUris.every(isLocalRedirectUri)
    ) {
        return 'other'
    }

    const normalizedName = params.clientName.toLowerCase()
    if (normalizedName.includes('grok')) {
        return 'grok'
    }
    if (
        normalizedName.includes('codex') ||
        params.redirectUris.some(isLoopbackRedirectUri)
    ) {
        return 'codex'
    }
    if (normalizedName.includes('claude')) {
        return 'claude'
    }
    return 'other'
}

function getJsonObject(
    value: Json | null | undefined,
): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return {}
    }

    return value
}

function inferMcpOAuthClientSource(params: {
    kind: McpOAuthAgentKind
    clientName: string
    clientMetadata?: Json | null
}): McpOAuthClientSource {
    if (params.kind === 'other') {
        return 'other_mcp_client'
    }
    const metadata = getJsonObject(params.clientMetadata)
    const metadataSource = metadata.memex_client_source
    if (
        metadataSource === 'memex_codex_plugin' ||
        metadataSource === 'memex_claude_plugin' ||
        metadataSource === 'memex_grok_plugin'
    ) {
        return metadataSource
    }

    const normalizedName = params.clientName.toLowerCase()
    if (
        params.kind === 'codex' ||
        normalizedName.includes('memex codex') ||
        normalizedName.includes('codex plugin')
    ) {
        return 'memex_codex_plugin'
    }
    if (
        params.kind === 'claude' ||
        normalizedName.includes('memex claude') ||
        normalizedName.includes('claude plugin')
    ) {
        return 'memex_claude_plugin'
    }
    if (
        params.kind === 'grok' ||
        normalizedName.includes('memex grok') ||
        normalizedName.includes('grok bot plugin')
    ) {
        return 'memex_grok_plugin'
    }

    return 'other_mcp_client'
}

type McpClientSourcesLogicDeps = BackendLogicProps<'mcpServer'>

export class McpClientSourcesLogic extends Logic<
    McpClientSourcesLogicDeps,
    Record<never, never>
> {
    constructor(deps: McpClientSourcesLogicDeps) {
        super({ deps, initialState: {} })
    }

    async listActiveClientSourcesForUser(
        userId: string,
    ): Promise<McpOAuthClientSource[]> {
        const clients =
            await this.deps.storage.mcpServer.listActiveClientsForUser(userId)
        return clients.map((client) =>
            inferMcpOAuthClientSource({
                kind: inferMcpOAuthAgentKind({
                    clientName: client.client_name,
                    redirectUris: client.redirect_uris,
                }),
                clientName: client.client_name,
                clientMetadata: client.metadata,
            }),
        )
    }
}
