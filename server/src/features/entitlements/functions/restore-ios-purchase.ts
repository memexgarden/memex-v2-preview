import type { RestoreIOSPurchaseOutput } from '@app/common/features/entitlements/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'

export async function restoreIOSPurchase(
    _payload: Record<string, never>,
    deps: FunctionHandlerDeps,
): Promise<RestoreIOSPurchaseOutput> {
    return deps.mobilePurchaseWorkflow.restoreIOSPurchase(deps.userId)
}

export const restoreIOSPurchaseOptions: FunctionHandlerOptions = {
    requiresAuth: true,
    requireServerVerifiedAuth: true,
}
