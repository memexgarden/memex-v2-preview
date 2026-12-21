import { Logic } from '@app/common/features/core/logic/logic'
import {
    getPdfSaveUsageMicros,
    PDF_PAGES_PER_BILLING_BLOCK,
    USAGE_LIST_PRICE_MICROS,
    X_OWN_KEY_SAVE_USAGE_MICROS,
} from '@app/common/features/entitlements/constants'
import {
    getTotalUsageBalanceMicros,
    hasSufficientUsageBalanceMicros,
    normalizeUsageMicros,
} from '@app/common/features/entitlements/utils/usage-balance'
import type { BackendLogicProps } from '../../../functions/types'
import type { XCredentialStatusLogic } from '../../twitter/logic/x-credential-status-logic'
import type { UsersAccountLogic } from '../../users/types'
import {
    EntitlementsUnavailableError,
    getBaseSaveUsageListPriceMicros,
    SaveInsufficientCreditsError,
} from '../utils/content-billing'

type ContentBillingLogicDeps = BackendLogicProps & {
    users: Pick<
        UsersAccountLogic,
        | 'getEntitlement'
        | 'getEntitlementResolution'
        | 'consumeUsageBalanceAtomically'
    >
    xCredentials: Pick<XCredentialStatusLogic, 'getCredentialStatus'>
    selfHosted: boolean
}

export class ContentBillingLogic extends Logic<
    ContentBillingLogicDeps,
    Record<string, never>
> {
    constructor(deps: ContentBillingLogicDeps) {
        super({ deps, initialState: {} })
    }

    async getTotalRemainingUsageBalanceMicros(userId: string): Promise<number> {
        const entitlement = await this.deps.users.getEntitlement(userId)
        return getTotalUsageBalanceMicros(entitlement)
    }

    // What adding this content to the user's library costs. PDFs are priced by
    // page count; everything else by content type. The price is charged by the
    // library-save RPC in the same transaction as the insert.
    async resolveLibrarySaveChargeMicros(params: {
        userId: string
        contentType: string
        pdfPageCount?: number | null
        skipBilling?: boolean
    }): Promise<number> {
        if (params.skipBilling || this.deps.selfHosted) {
            return 0
        }

        if (params.contentType === 'pdf') {
            return getPdfSaveUsageMicros(params.pdfPageCount ?? 1)
        }

        const listPriceMicros = getBaseSaveUsageListPriceMicros(
            params.contentType,
        )
        if (
            listPriceMicros > 0 &&
            (params.contentType === 'twitter' ||
                params.contentType === 'twitterProfile')
        ) {
            // The content is fetched with the user's own X credentials.
            const credentialStatus =
                await this.deps.xCredentials.getCredentialStatus(params.userId)
            if (credentialStatus.configured && credentialStatus.valid) {
                return X_OWN_KEY_SAVE_USAGE_MICROS
            }
        }

        return listPriceMicros
    }

    async getMaxBillablePdfPages(userId: string): Promise<number | undefined> {
        if (this.deps.selfHosted) {
            return undefined
        }
        const balanceMicros =
            await this.getTotalRemainingUsageBalanceMicros(userId)
        const affordableBlocks = Math.floor(
            balanceMicros / USAGE_LIST_PRICE_MICROS.PDF_PER_PAGE_BLOCK,
        )

        return affordableBlocks * PDF_PAGES_PER_BILLING_BLOCK
    }

    async assertCanStartSaveStep(
        userId: string,
        requiredUsageMicros: number,
    ): Promise<void> {
        if (normalizeUsageMicros(requiredUsageMicros) === 0) {
            return
        }

        const entitlementState =
            await this.deps.users.getEntitlementResolution(userId)
        if (entitlementState.status !== 'ok') {
            throw new EntitlementsUnavailableError()
        }

        if (
            !hasSufficientUsageBalanceMicros(
                getTotalUsageBalanceMicros(entitlementState.entitlement),
                requiredUsageMicros,
            )
        ) {
            throw new SaveInsufficientCreditsError()
        }
    }

    // `allowPartial` is for work that has already been done (a finished
    // transcription): the remaining balance is taken instead of failing.
    async chargeUsageBalance(params: {
        userId: string
        usageMicros: number
        action: string
        details?: Record<string, unknown>
        allowPartial?: boolean
    }): Promise<void> {
        const usageMicros = normalizeUsageMicros(params.usageMicros)
        if (usageMicros <= 0) {
            return
        }

        const result = await this.deps.users.consumeUsageBalanceAtomically({
            userId: params.userId,
            usageMicros,
            now: Date.now(),
        })
        if (result.success) {
            return
        }

        if (result.reason !== 'insufficient_usage_balance') {
            throw new EntitlementsUnavailableError()
        }

        const remainingUsageMicros = getTotalUsageBalanceMicros(
            result.remainingUsageBalance,
        )
        if (!params.allowPartial) {
            throw new SaveInsufficientCreditsError()
        }
        if (remainingUsageMicros > 0) {
            const partialDebit =
                await this.deps.users.consumeUsageBalanceAtomically({
                    userId: params.userId,
                    usageMicros: remainingUsageMicros,
                    now: Date.now(),
                })
            if (!partialDebit.success) {
                if (partialDebit.reason === 'insufficient_usage_balance') {
                    throw new SaveInsufficientCreditsError()
                }
                throw new EntitlementsUnavailableError()
            }
        }
    }
}
