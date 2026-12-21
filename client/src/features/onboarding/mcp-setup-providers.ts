import type { IconSource } from '../icons/types'
import { PuzzleIcon } from '@/features/icons'

export type McpSetupProviderId =
    | 'claude'
    | 'chatgpt'
    | 'grok'
    | 'openclaw'
    | 'hermes'
    | 'mcp'

export interface McpSetupProvider {
    id: McpSetupProviderId
    label: string
    icon: IconSource
    /** 'oauth' providers sign in to Memex themselves; 'apiKey' ones send the key in the X-Api-Key header. */
    authMode: 'oauth' | 'apiKey'
    instructions: string[]
}

export const MCP_SETUP_PROVIDERS: McpSetupProvider[] = [
    {
        id: 'claude',
        label: 'Claude',
        icon: 'claude',
        authMode: 'oauth',
        instructions: [
            'Open Claude → Settings → Connectors and click "Add custom connector".',
            'Name it "Memex" and paste the MCP URL.',
            'Click Connect and sign in to Memex.',
        ],
    },
    {
        id: 'chatgpt',
        label: 'ChatGPT',
        icon: 'appChatgpt',
        authMode: 'oauth',
        instructions: [
            'Open ChatGPT → Settings → Apps & Connectors → Advanced settings and turn on Developer mode.',
            'Click Create, name it "Memex" and paste the MCP URL.',
            'Choose OAuth as authentication, save, then sign in to Memex.',
            'Enable the Memex connector in a new chat.',
        ],
    },
    {
        id: 'grok',
        label: 'Grok',
        icon: 'grok',
        authMode: 'oauth',
        instructions: [
            'Open grok.com/connectors and click "New Connector".',
            'Choose Custom, name it "Memex" and paste the MCP URL.',
            'Finish the sign-in to Memex. Grok then lists the Memex tools.',
        ],
    },
    {
        id: 'openclaw',
        label: 'OpenClaw',
        icon: 'openclaw',
        authMode: 'apiKey',
        instructions: [
            'Run `openclaw mcp add memex --url <MCP URL> --transport streamable-http`.',
            'In your OpenClaw config, add the header `X-Api-Key: <API key>` under `mcp.servers.memex.headers`.',
            'Restart the Gateway, then run `openclaw doctor --probe` to check the connection.',
        ],
    },
    {
        id: 'hermes',
        label: 'Hermes',
        icon: 'hermesagent',
        authMode: 'apiKey',
        instructions: [
            'Open `~/.hermes/config.yaml`.',
            'Under `mcp_servers`, add a `memex` entry with `url: <MCP URL>` and `headers: { X-Api-Key: <API key> }`.',
            'Run `/reload-mcp` in Hermes to load the Memex tools.',
        ],
    },
    {
        id: 'mcp',
        label: 'MCP',
        icon: PuzzleIcon,
        authMode: 'apiKey',
        instructions: [
            'Add a streamable HTTP MCP server and paste the MCP URL.',
            'If your client supports OAuth, sign in to Memex when it asks.',
            'Otherwise send the API key in the `X-Api-Key` header.',
        ],
    },
]

export function getMcpSetupProvider(
    providerId: McpSetupProviderId,
): McpSetupProvider {
    const provider = MCP_SETUP_PROVIDERS.find(({ id }) => id === providerId)
    if (provider == null) {
        throw new Error(`Unknown MCP setup provider: ${providerId}`)
    }
    return provider
}
