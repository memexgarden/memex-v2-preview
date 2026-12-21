import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import { chargeMcpApiRequest, McpServerLogic } from '../logic/mcp-server-logic'

export { chargeMcpApiRequest, McpServerLogic }

export async function mcpServer(
    payload: unknown,
    deps: FunctionHandlerDeps,
): Promise<Response> {
    return new McpServerLogic(deps).execute(payload)
}

export const mcpServerOptions: FunctionHandlerOptions = {
    requiresAuth: false,
    skipAuthResolution: true,
    skipBodyParsing: true,
    cors: {
        allowedOrigins: ['*'],
        allowCredentials: true,
    },
}
