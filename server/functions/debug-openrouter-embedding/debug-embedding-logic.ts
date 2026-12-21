import type {
    DebugEmbeddingInput,
    DebugEmbeddingResult,
    VertexEmbeddingServiceInterface,
} from './types.ts'

const DEFAULT_VERTEX_MODEL = 'gemini-embedding-2'

export class DebugEmbeddingLogic {
    constructor(
        private readonly vertexService: VertexEmbeddingServiceInterface,
    ) {}

    async execute(input: DebugEmbeddingInput): Promise<DebugEmbeddingResult> {
        if (input.vertexServiceUsage != null) {
            const result = await this.vertexService.inspectServiceUsage(
                input.vertexServiceUsage,
            )
            return {
                status: 200,
                body: result,
            }
        }

        if (input.vertex === true) {
            const result = await this.vertexService.requestEmbedding({
                model: input.model ?? DEFAULT_VERTEX_MODEL,
                content: typeof input.input === 'string' ? input.input : 'test',
                dimensions: input.dimensions,
            })
            return {
                status: 200,
                body: result,
            }
        }

        return {
            status: 410,
            body: {
                error: 'Direct OpenRouter debug calls are disabled because they bypass invocation cost capture',
            },
        }
    }
}
