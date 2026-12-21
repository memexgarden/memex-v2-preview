import type { FunctionHandlerOptions } from './types'

export const agentRuntimeServiceAuth = {
    envVar: 'AGENT_RUNTIME_INTERNAL_TOKEN',
    headerName: 'x-agent-service-token',
    userIdHeader: 'x-memex-user-id',
} satisfies NonNullable<FunctionHandlerOptions['serviceAuth']>
