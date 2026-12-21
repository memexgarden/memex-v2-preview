import type { FetchedSocialContent } from '@app/common/features/content-api/types'
import type {
    MemexServicesAccount,
    MemexServicesOpenRouterResponse,
} from '@app/common/features/memex-services/contracts'
import { runHandlerEffect } from '../../core/handlers/handler-effect'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import type { EmbeddingResponse } from '../../open-router/services/embedding-request'
import type { MemexServicesCaller } from '../logic/memex-services-logic'

const BEARER = /^Bearer\s+(\S+)$/i

export async function selfHostedServices(
    payload: unknown,
    deps: FunctionHandlerDeps,
): Promise<
    | MemexServicesAccount
    | EmbeddingResponse
    | FetchedSocialContent
    | MemexServicesOpenRouterResponse
> {
    const { headers } = deps.request
    const authorization = headers.get('authorization')
    // A bearer is always the instance token: a Memex session that the wrapper
    // resolved from it must not spend the credits.
    const caller: MemexServicesCaller = authorization
        ? {
              kind: 'instance-token',
              token: BEARER.exec(authorization)?.[1] ?? null,
          }
        : {
              kind: 'api-key',
              userId: headers.has('x-api-key') ? deps.userId : null,
          }
    return runHandlerEffect(
        deps.memexServicesWorkflow.execute(caller, payload),
        deps.request,
    )
}

// The wrapper resolves an account API key with the shared resolver. The
// instance token is no Memex session, so an unknown bearer reaches the handler.
export const selfHostedServicesOptions: FunctionHandlerOptions = {
    allowApiKey: true,
    passThroughInvalidAuth: true,
}
