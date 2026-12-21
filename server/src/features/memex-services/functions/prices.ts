import type { MemexPrices } from '@app/common/features/memex-services/prices'
import { runHandlerEffect } from '../../core/handlers/handler-effect'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'

export async function prices(
    _payload: Record<string, never>,
    deps: FunctionHandlerDeps,
): Promise<MemexPrices> {
    return runHandlerEffect(deps.contentApiWorkflow.prices.read(), deps.request)
}

export const pricesOptions: FunctionHandlerOptions = {
    requiresAuth: false,
}
