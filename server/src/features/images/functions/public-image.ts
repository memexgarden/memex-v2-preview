import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import { PublicImageLogic } from '../logic/public-image-logic'

export async function publicImage(
    _payload: unknown,
    deps: FunctionHandlerDeps,
): Promise<Response> {
    return new PublicImageLogic(deps).execute()
}

export const publicImageOptions: FunctionHandlerOptions = {
    requiresAuth: false,
    skipBodyParsing: true,
    cors: { allowedOrigins: ['*'], allowCredentials: false },
}
