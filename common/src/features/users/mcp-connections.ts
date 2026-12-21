export type McpConnectedProviders = Record<'codex' | 'claude' | 'grok', boolean>

/**
 * Which Memex agent plugins hold a live MCP OAuth grant, given the client
 * sources of the user's active (unrevoked, unexpired) MCP refresh tokens.
 */
export function getMcpConnectedProviders(
    activeClientSources: readonly string[],
): McpConnectedProviders {
    return {
        codex: activeClientSources.includes('memex_codex_plugin'),
        claude: activeClientSources.includes('memex_claude_plugin'),
        grok: activeClientSources.includes('memex_grok_plugin'),
    }
}

export function normalizeMcpConnectedProviders(
    value: unknown,
): McpConnectedProviders | undefined {
    if (!value || typeof value !== 'object') return undefined
    if (!('codex' in value) || !('claude' in value) || !('grok' in value)) {
        return undefined
    }
    if (
        typeof value.codex !== 'boolean' ||
        typeof value.claude !== 'boolean' ||
        typeof value.grok !== 'boolean'
    ) {
        return undefined
    }
    return { codex: value.codex, claude: value.claude, grok: value.grok }
}
