import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type {
    ExecuteMemexActionOutput,
    MemexActionId,
} from '@app/common/features/agent-actions'
import {
    NativeWebMcpToolRegistrationService,
    toWebMcpToolResult,
    type WebMcpToolResult,
} from '@/features/webmcp/services/native-tool-registration'

export type DashboardInPageMcpHandlers = {
    search: (input: Record<string, unknown>) => Promise<unknown> | unknown
    selectView: (input: Record<string, unknown>) => Promise<unknown> | unknown
    openViews: () => Promise<unknown> | unknown
    openSettings: () => Promise<unknown> | unknown
}

type JsonRpcId = string | number | null

type JsonRpcRequest = {
    jsonrpc: '2.0'
    id?: JsonRpcId
    method: string
    params?: Record<string, unknown>
}

type JsonRpcResponse =
    | { jsonrpc: '2.0'; id: JsonRpcId; result: unknown }
    | {
          jsonrpc: '2.0'
          id: JsonRpcId
          error: { code: number; message: string; data?: unknown }
      }

export type DashboardInPageMcpApi = {
    readonly transport: 'in-page-json-rpc-2.0'
    readonly lifecycle: 'dashboard-mounted'
    request: (request: JsonRpcRequest) => Promise<JsonRpcResponse>
}

const getErrorMessage = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

const asRecord = (value: unknown): Record<string, unknown> => {
    if (value == null) {
        return {}
    }
    if (typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('Tool arguments must be an object')
    }
    return value as Record<string, unknown>
}

export class DashboardInPageMcpService {
    private readonly nativeRegistration: NativeWebMcpToolRegistrationService
    private api: DashboardInPageMcpApi | null = null

    constructor(
        private readonly dependencies: {
            logger: LoggerServiceInterface
            document: Document
            window: Window
            handlers: DashboardInPageMcpHandlers
        },
    ) {
        this.nativeRegistration = new NativeWebMcpToolRegistrationService(
            dependencies.document,
            dependencies.logger,
        )
    }

    async mount(): Promise<void> {
        if (this.api != null) {
            return
        }

        // Browser agents can discover the endpoint immediately. Load schemas on its
        // first call, or when the browser supports native tool registration.
        let target:
            | ReturnType<DashboardInPageMcpService['compileTarget']>
            | undefined
        const getTarget = () => (target ??= this.compileTarget())
        const getToolDefinitions = async () =>
            (await getTarget()).gateways.map((gateway) => ({
                name: gateway.name,
                title: gateway.title,
                description: gateway.description,
                annotations: gateway.annotations,
                inputSchema: gateway.jsonSchema,
            }))

        const callTool = async (
            name: string,
            args: Record<string, unknown>,
        ): Promise<WebMcpToolResult> => {
            const target = await getTarget()
            if (name === 'discover_actions') {
                const request =
                    typeof args.request === 'string' ? args.request : ''
                const maxActions =
                    typeof args.maxActions === 'number'
                        ? args.maxActions
                        : undefined
                return toWebMcpToolResult({
                    actions: target.discoverActions({
                        request,
                        maxActions,
                    }),
                })
            }

            if (name === 'read_action' || name === 'write_action') {
                if (typeof args.actionId !== 'string') {
                    throw new Error(`${name} requires actionId`)
                }
                return toWebMcpToolResult(
                    await target.executeAction(
                        {
                            toolName: name,
                            actionId: args.actionId as MemexActionId,
                            input: asRecord(args.input),
                        },
                        this.dependencies.handlers,
                    ),
                )
            }

            throw new Error(`Unknown dashboard MCP tool: ${name}`)
        }

        const request = async (
            rpcRequest: JsonRpcRequest,
        ): Promise<JsonRpcResponse> => {
            const id = rpcRequest?.id ?? null
            if (rpcRequest?.jsonrpc !== '2.0' || !rpcRequest.method) {
                return {
                    jsonrpc: '2.0',
                    id,
                    error: { code: -32600, message: 'Invalid Request' },
                }
            }

            try {
                if (rpcRequest.method === 'tools/list') {
                    return {
                        jsonrpc: '2.0',
                        id,
                        result: { tools: await getToolDefinitions() },
                    }
                }
                if (rpcRequest.method === 'tools/call') {
                    const params = asRecord(rpcRequest.params)
                    if (typeof params.name !== 'string') {
                        throw new Error('tools/call requires a tool name')
                    }
                    return {
                        jsonrpc: '2.0',
                        id,
                        result: await callTool(
                            params.name,
                            asRecord(params.arguments),
                        ),
                    }
                }
                return {
                    jsonrpc: '2.0',
                    id,
                    error: { code: -32601, message: 'Method not found' },
                }
            } catch (error) {
                return {
                    jsonrpc: '2.0',
                    id,
                    error: {
                        code: -32602,
                        message: getErrorMessage(error),
                    },
                }
            }
        }

        this.api = Object.freeze({
            transport: 'in-page-json-rpc-2.0' as const,
            lifecycle: 'dashboard-mounted' as const,
            request,
        })
        Object.defineProperty(this.dependencies.window, 'memexDashboardMcp', {
            configurable: true,
            enumerable: true,
            value: this.api,
            writable: false,
        })

        this.dependencies.document.addEventListener(
            'memex:mcp:request',
            this.handleDocumentRequest,
        )

        if (
            !('modelContext' in this.dependencies.document) ||
            this.dependencies.document.modelContext == null
        ) {
            return
        }
        const api = this.api
        const toolDefinitions = await getToolDefinitions()
        if (this.api !== api) return
        this.nativeRegistration.mount(
            toolDefinitions.map((tool) => ({
                ...tool,
                execute: (input) => callTool(tool.name, input),
            })),
        )
    }

    private async compileTarget() {
        const { compileMemexMcpTarget } =
            await import('@app/common/features/agent-actions/compiler')
        return compileMemexMcpTarget<
            DashboardInPageMcpHandlers,
            ExecuteMemexActionOutput
        >({
            target: 'dashboard-ui',
            executors: {
                ['dashboard.show_search']: async ({
                    action,
                    input,
                    context,
                }) => ({
                    status: 'completed',
                    actionId: action.id,
                    output: await context.search(input),
                }),
                ['dashboard.select_view']: async ({
                    action,
                    input,
                    context,
                }) => ({
                    status: 'completed',
                    actionId: action.id,
                    output: await context.selectView(input),
                }),
                ['dashboard.open_views']: async ({ action, context }) => ({
                    status: 'completed',
                    actionId: action.id,
                    output: await context.openViews(),
                }),
                ['dashboard.open_settings']: async ({ action, context }) => ({
                    status: 'completed',
                    actionId: action.id,
                    output: await context.openSettings(),
                }),
            },
        })
    }

    unmount(): void {
        this.nativeRegistration.unmount()
        this.dependencies.document.removeEventListener(
            'memex:mcp:request',
            this.handleDocumentRequest,
        )

        const scopedWindow = this.dependencies.window as Window & {
            memexDashboardMcp?: DashboardInPageMcpApi
        }
        if (scopedWindow.memexDashboardMcp === this.api) {
            delete scopedWindow.memexDashboardMcp
        }
        this.api = null
    }

    private readonly handleDocumentRequest = (event: Event): void => {
        if (!(event instanceof CustomEvent) || this.api == null) {
            return
        }
        const request = event.detail as JsonRpcRequest
        void this.api.request(request).then((response) => {
            this.dependencies.document.dispatchEvent(
                new CustomEvent('memex:mcp:response', { detail: response }),
            )
        })
    }
}
