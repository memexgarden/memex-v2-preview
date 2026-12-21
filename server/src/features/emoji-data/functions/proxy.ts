import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import { EmojiDataProxyLogic } from '../logic/proxy'

export async function emojiDataProxy(
    _payload: unknown,
    deps: FunctionHandlerDeps,
): Promise<Response> {
    return new EmojiDataProxyLogic(deps.services.emojiData).proxy(deps.request)
}

export const emojiDataProxyOptions: FunctionHandlerOptions = {
    requiresAuth: false,
    skipBodyParsing: true,
    cors: { allowedOrigins: ['*'], allowCredentials: false },
}
