import type { CurrentBillingSummary } from '@app/common/features/entitlements/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'

export async function getCurrentBillingSummary(
    _payload: Record<string, never>,
    deps: FunctionHandlerDeps,
): Promise<CurrentBillingSummary> {
    return deps.billingSummaryWorkflow.getCurrentBillingSummary(deps.userId)
}

export const getCurrentBillingSummaryOptions: FunctionHandlerOptions = {
    requiresAuth: true,
    requireServerVerifiedAuth: true,
}
