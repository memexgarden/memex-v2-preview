import type { AuthSessionPayload } from '@app/common/features/auth/services/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import { resolveLandingDemoOwnerUserId } from '../../demo-mode/landing-demo'
import { signInToLandingDemo } from '../services/user-sessions'
import { getMemexCorsAllowedOrigins } from '../../../utils/web-app-origin'

export const createLandingDemoSessionOptions: FunctionHandlerOptions = {
    requiresAuth: false,
    passThroughInvalidAuth: true,
    cors: {
        allowedOrigins: getMemexCorsAllowedOrigins(),
        allowCredentials: true,
    },
}

export async function createLandingDemoSession(
    input: { slug?: string | null },
    deps: FunctionHandlerDeps,
): Promise<{ session: AuthSessionPayload }> {
    const userId = resolveLandingDemoOwnerUserId(input.slug, {
        apiUrl: deps.getApiUrl(),
    })
    if (!userId) {
        throw new Error('Unknown landing demo slug')
    }

    return {
        session: await signInToLandingDemo(userId, deps),
    }
}
