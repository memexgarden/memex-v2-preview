import type { MemexActionDefinition } from './types'

const CANONICAL_ACTION_API = {
    agentToolName: 'execute_action',
    rest: { method: 'POST', path: '/execute-action' },
} as const

/**
 * For actions that send data out, delete, or spend money. A runtime agent cannot
 * run these; OAuth and API callers act under their host's own confirmation.
 */
export const AGENT_APPROVAL_REQUIRED = {
    agent: 'required',
    mcp: 'none',
    api: 'none',
} as const

export function defineAction(
    action: Omit<MemexActionDefinition, 'api'>,
): MemexActionDefinition {
    return {
        ...action,
        api: {
            ...CANONICAL_ACTION_API,
            mcpToolName:
                action.effect === 'read' ? 'read_action' : 'write_action',
        },
    }
}

export function defineHeadlessAction(
    action: Omit<MemexActionDefinition, 'api' | 'bindings'>,
): MemexActionDefinition {
    return defineAction({
        ...action,
        bindings: {
            agent: 'execute_action',
            mcp: 'execute_action',
            api: 'execute-action',
        },
    })
}
