import type { AgentCreateUserInput, AgentCreateUserOutput } from '../types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import { AGENT_CREATE_USER_RECOVERY_HINT } from '../logic/agent-create-user-logic'

function constantTimeEquals(
    a: string | null | undefined,
    b: string | null | undefined,
): boolean {
    const expected = typeof a === 'string' ? a : ''
    const actual = typeof b === 'string' ? b : ''
    const encoder = new TextEncoder()
    const expectedBytes = encoder.encode(expected)
    const actualBytes = encoder.encode(actual)
    let diff = expectedBytes.length ^ actualBytes.length
    const maxLength = Math.max(expectedBytes.length, actualBytes.length)

    for (let i = 0; i < maxLength; i++) {
        const left = i < expectedBytes.length ? expectedBytes[i] : 0
        const right = i < actualBytes.length ? actualBytes[i] : 0
        diff |= left ^ right
    }

    return diff === 0
}

export async function agentCreateUser(
    payload: AgentCreateUserInput,
    deps: FunctionHandlerDeps,
): Promise<AgentCreateUserOutput | Response> {
    const { serviceToken, logic } = deps.agentCreateUserWorkflow
    const incomingToken = deps.request.headers.get('x-agent-service-token')
    if (!serviceToken || !constantTimeEquals(serviceToken, incomingToken)) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
        }) as never
    }

    const result = await logic.create(payload)
    if ('existingUserEmail' in result) {
        return new Response(
            JSON.stringify({
                error: 'USER_ALREADY_EXISTS',
                message: 'A user account already exists for this email.',
                userEmail: result.existingUserEmail,
                recoveryHint: AGENT_CREATE_USER_RECOVERY_HINT,
            }),
            {
                status: 409,
                headers: { 'Content-Type': 'application/json' },
            },
        )
    }

    return result
}

export const agentCreateUserOptions: FunctionHandlerOptions = {
    requiresAuth: false,
}
