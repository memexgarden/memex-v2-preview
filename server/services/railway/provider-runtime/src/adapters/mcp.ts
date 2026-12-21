import type { AiRuntimeMcpServerConfig } from '@app/common/features/ai-runtime'

function getHeaders(server: AiRuntimeMcpServerConfig): Record<string, string> {
    const raw = server.metadata?.headers
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    return Object.fromEntries(
        Object.entries(raw).filter(
            (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
    )
}

export function toHttpMcpServers(servers: AiRuntimeMcpServerConfig[]): Array<{
    id: string
    name: string
    url: string
    headers: Record<string, string>
}> {
    return servers.flatMap((server) =>
        server.enabled && server.transport === 'http' && server.url
            ? [
                  {
                      id: server.id,
                      name: server.name,
                      url: server.url,
                      headers: getHeaders(server),
                  },
              ]
            : [],
    )
}
