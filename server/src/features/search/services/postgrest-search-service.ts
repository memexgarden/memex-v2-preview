export type SearchRpcName =
    | 'lexical_search_v2'
    | 'hybrid_search_v2'
    | 'qdrant_hybrid_search_v1'
    | 'qdrant_rerank_candidates_v1'
    | 'qdrant_search_content_scope_v1'

export interface SearchServiceInterface {
    executeSearchRpc(params: {
        apiUrl: string
        rpcName: SearchRpcName
        apiKey: string
        authorizationHeader: string
        payload: Record<string, unknown>
    }): Promise<unknown>
}

export class PostgrestSearchService implements SearchServiceInterface {
    constructor(
        private readonly fetch: typeof globalThis.fetch,
        _functionsUrl?: string,
    ) {}

    async executeSearchRpc(params: {
        apiUrl: string
        rpcName: SearchRpcName
        apiKey: string
        authorizationHeader: string
        payload: Record<string, unknown>
    }): Promise<unknown> {
        const response = await this.fetch(
            `${params.apiUrl}/api/v1/rest/rpc/${params.rpcName}`,
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    'x-memex-key': params.apiKey,
                    Authorization: params.authorizationHeader,
                },
                body: JSON.stringify(params.payload),
            },
        )
        const responseBody = await this.parseResponseBody(response)

        if (!response.ok) {
            throw (
                responseBody ?? {
                    message: `${params.rpcName} RPC failed with status ${response.status}`,
                }
            )
        }

        return responseBody
    }

    private async parseResponseBody(response: Response): Promise<unknown> {
        const responseText = await response.text()
        if (responseText.trim().length === 0) {
            return null
        }

        try {
            return JSON.parse(responseText) as unknown
        } catch {
            return { message: responseText }
        }
    }
}
