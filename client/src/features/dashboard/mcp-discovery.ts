import { getClientPublicEndpoints } from '@/setup/api-url'

const MCP_ACTION_CATALOG_ELEMENT_ID = 'memex-mcp-action-catalog'
const MCP_SERVER_CARD_PATH = '/.well-known/mcp/server-card.json'

function buildMcpActionCatalog() {
    const endpoints = getClientPublicEndpoints()
    return {
        schemaVersion: '1.0',
        name: 'Memex dashboard MCP discovery manifest',
        mcpServer: {
            endpoint: endpoints.mcpUrl,
            serverCard: new URL(MCP_SERVER_CARD_PATH, endpoints.publicOrigin)
                .href,
            transport: 'streamable-http',
            authentication: 'oauth2',
        },
        inPage: {
            lifecycle: 'dashboard-mounted',
            tools: ['discover_actions', 'read_action', 'write_action'],
            preferred: {
                transport: 'webmcp',
                api: 'document.modelContext',
            },
            compatibility: {
                transport: 'in-page-json-rpc-2.0',
                windowApi: 'window.memexDashboardMcp.request',
                requestEvent: 'memex:mcp:request',
                responseEvent: 'memex:mcp:response',
                methods: ['tools/list', 'tools/call'],
            },
        },
        instructions: [
            'Connect to the MCP endpoint and authenticate.',
            'Call discover_actions with a plain-language request to select relevant actions.',
            'Call the read_action or write_action tool named by the selected action card with its actionId and input object.',
            'When the dashboard is mounted in an agent browser, prefer document.modelContext; otherwise call window.memexDashboardMcp.request with JSON-RPC 2.0.',
        ],
    } as const
}

export function exposeDashboardMcpCatalog(params: {
    document: Document
    location: Location
    window: Window
}): void {
    const catalog = buildMcpActionCatalog()
    let catalogElement = params.document.getElementById(
        MCP_ACTION_CATALOG_ELEMENT_ID,
    )

    if (catalogElement == null) {
        catalogElement = params.document.createElement('script')
        catalogElement.id = MCP_ACTION_CATALOG_ELEMENT_ID
        catalogElement.setAttribute('type', 'application/json')
        params.document.head.appendChild(catalogElement)
    }

    catalogElement.textContent = JSON.stringify(catalog)

    const endpointMeta = params.document.querySelector<HTMLMetaElement>(
        'meta[name="mcp-server"]',
    )
    endpointMeta?.setAttribute('content', catalog.mcpServer.endpoint)
    params.document
        .querySelector('a[rel="service"][href="/api/mcp"]')
        ?.setAttribute('href', catalog.mcpServer.endpoint)

    Object.defineProperty(params.window, 'memexMcpCatalog', {
        configurable: true,
        enumerable: true,
        value: Object.freeze(catalog),
        writable: false,
    })
}
