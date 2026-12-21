import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
export type WebMcpToolResult = {
    content: Array<{ type: 'text'; text: string }>
    structuredContent: unknown
    isError?: boolean
}

export type WebMcpToolDefinition = {
    name: string
    title?: string
    description: string
    inputSchema: Record<string, unknown>
    annotations?: {
        readOnlyHint?: boolean
        destructiveHint?: boolean
        idempotentHint?: boolean
        openWorldHint?: boolean
    }
    execute: (
        input: Record<string, unknown>,
    ) => Promise<WebMcpToolResult> | WebMcpToolResult
}

type NativeModelContext = {
    registerTool: (
        tool: WebMcpToolDefinition,
        options?: { signal?: AbortSignal },
    ) => void | Promise<void>
}

export const toWebMcpToolResult = (value: unknown): WebMcpToolResult => ({
    content: [
        {
            type: 'text',
            text: JSON.stringify(value) ?? 'null',
        },
    ],
    structuredContent: value,
})

export interface WebMcpToolRegistrationServiceInterface {
    mount(tools: WebMcpToolDefinition[]): void
    unmount(): void
}

export class NativeWebMcpToolRegistrationService implements WebMcpToolRegistrationServiceInterface {
    private registrationController: AbortController | null = null

    constructor(
        private readonly document: Document,
        private readonly logger: LoggerServiceInterface,
    ) {}

    mount(tools: WebMcpToolDefinition[]): void {
        if (this.registrationController != null) {
            return
        }

        const modelContext = (
            this.document as Document & { modelContext?: NativeModelContext }
        ).modelContext
        if (modelContext == null) {
            return
        }

        this.registrationController = new AbortController()
        for (const tool of tools) {
            try {
                void Promise.resolve(
                    modelContext.registerTool(tool, {
                        signal: this.registrationController.signal,
                    }),
                ).catch((error) => {
                    this.logger.warn('Could not register WebMCP tool', {
                        toolName: tool.name,
                        error,
                    })
                })
            } catch (error) {
                this.logger.warn('Could not register WebMCP tool', {
                    toolName: tool.name,
                    error,
                })
            }
        }
    }

    unmount(): void {
        this.registrationController?.abort()
        this.registrationController = null
    }
}
