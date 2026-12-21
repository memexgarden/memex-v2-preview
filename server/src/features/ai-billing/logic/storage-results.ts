import type { ModelCreditBalance } from '@app/common/features/entitlements/ai-billing'
import type { AiBillingModelCreditBalanceRow } from '../storage'

export function balanceFromRow(
    row: AiBillingModelCreditBalanceRow,
): ModelCreditBalance {
    return {
        availableMicros: Number(row.available_micros),
        reservedMicros: Number(row.reserved_micros),
        deficitMicros: Number(row.deficit_micros),
    }
}
