import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'

type DiscoverActionsInput = {
    request?: unknown
    maxActions?: unknown
}

function normalizeRequest(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function normalizeMaxActions(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value)
        ? Math.trunc(value)
        : undefined
}

export async function discoverActions(
    input: DiscoverActionsInput | undefined,
    deps: FunctionHandlerDeps,
) {
    return {
        actions: deps.mcpRuntimeWorkflow.discoverActions({
            request: normalizeRequest(input?.request),
            maxActions: normalizeMaxActions(input?.maxActions),
        }),
    }
}

export const discoverActionsOptions: FunctionHandlerOptions = {
    requiresAuth: true,
}
