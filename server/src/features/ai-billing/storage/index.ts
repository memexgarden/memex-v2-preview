import type { ModelCreditActivity } from '@app/common/features/entitlements/ai-billing'

export type AiBillingModelCreditBalanceRow = {
    available_micros: number
    reserved_micros: number
    deficit_micros: number
}

export type AiBillingStorageInterface = {
    getModelCreditBalance(
        userId?: string,
    ): Promise<AiBillingModelCreditBalanceRow>
    getModelCreditActivity(userId: string): Promise<ModelCreditActivity>
}
