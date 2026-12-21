import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import {
    AuthLogic,
    type InitializeUserOutput,
    type InitializeUserPayload,
} from '../logic'
import { getMemexCorsAllowedOrigins } from '../../../utils/web-app-origin'

export const initializeUserOptions: FunctionHandlerOptions = {
    requiresAuth: true,
    requireServerVerifiedAuth: true,
    oauthExposure: false,
    cors: {
        allowedOrigins: getMemexCorsAllowedOrigins(),
        allowCredentials: true,
    },
}

export async function initializeUser(
    payload: InitializeUserPayload | undefined,
    deps: FunctionHandlerDeps,
): Promise<InitializeUserOutput | Response> {
    return new AuthLogic(deps).initializeUser(payload)
}
