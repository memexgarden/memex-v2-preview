export type VertexServiceUsageMode = 'status' | 'enable'

export type DebugEmbeddingInput = {
    model?: string
    input?: unknown
    dimensions?: number
    encoding_format?: string
    provider?: unknown
    vertex?: boolean
    vertexServiceUsage?: VertexServiceUsageMode
}

export type DebugEmbeddingResult = {
    status: number
    body: Record<string, unknown>
}

export type VertexEmbeddingRequest = {
    instances: Array<{ content: string }>
    parameters: { outputDimensionality?: number }
}

export type VertexDiagnosticResponse = {
    status: number
    ok: boolean
    body: unknown
}

export type VertexServiceUsageResponse = VertexDiagnosticResponse & {
    request: {
        projectId: string
        vertexServiceUsage: VertexServiceUsageMode
    }
}

export type VertexEmbeddingResponse = VertexDiagnosticResponse & {
    request: VertexEmbeddingRequest
}

export interface VertexEmbeddingServiceInterface {
    inspectServiceUsage(
        mode: VertexServiceUsageMode,
    ): Promise<VertexServiceUsageResponse>
    requestEmbedding(input: {
        model: string
        content: string
        dimensions?: number
    }): Promise<VertexEmbeddingResponse>
}
