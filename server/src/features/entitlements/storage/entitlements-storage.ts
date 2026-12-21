import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { BackendDatabaseClient } from '../../../types/database'
import type {
    AiActionAuthorizationStatus,
    ModelCreditActivity,
} from '@app/common/features/entitlements/ai-billing'

type RpcResponse<Row> = Promise<{ data: Row[] | null; error: unknown }>

export type ModelCreditBalanceRpcRow = {
    available_micros: number
    reserved_micros: number
    deficit_micros: number
}

export type ModelCreditFundingRpcRow = ModelCreditBalanceRpcRow & {
    success: boolean
    reason: string
    funding_lot_id: string | null
    amount_micros: number
    available_micros_granted: number
}

export type ModelCreditReversalRpcRow = ModelCreditBalanceRpcRow & {
    success: boolean
    reason: string
    funding_lot_id: string | null
    cumulative_reversed_micros: number
}

export type BillingWebhookProvider =
    | 'stripe'
    | 'stripe-agentic-commerce'
    | 'revenuecat'

type PostgresErrorLike = { code?: string }

export class EntitlementsStorage {
    constructor(
        private readonly deps: {
            db: BackendDatabaseClient
            logger: LoggerServiceInterface
        },
    ) {}

    async grantV1CustomerFreeYear(params: {
        userId: string
        now: number
    }): Promise<
        | { applied: true; expiresAt: number }
        | { applied: false; expiresAt: number | null }
    > {
        const rpcClient = this.deps.db as unknown as {
            rpc: (
                name: string,
                args: Record<string, unknown>,
            ) => Promise<{
                data: Array<{
                    applied: boolean
                    expires_at_ms: number | null
                }> | null
                error: unknown
            }>
        }
        const { data, error } = await rpcClient.rpc(
            'memex_grant_v1_customer_free_year',
            {
                p_user_id: params.userId,
                p_now_ms: params.now,
            },
        )
        if (error) {
            throw error
        }

        const result = data?.[0]
        if (!result) {
            throw new Error('V1 customer free-year grant returned no result')
        }

        if (!result.applied) {
            return { applied: false, expiresAt: result.expires_at_ms }
        }
        if (result.expires_at_ms == null) {
            throw new Error('Applied V1 customer grant has no expiration')
        }

        return { applied: true, expiresAt: result.expires_at_ms }
    }

    async applyBillingWebhookEntitlements(params: {
        provider?: BillingWebhookProvider
        eventKey: string
        eventType: string
        resourceId: string
        userId: string
        productId: string | null
        usageBalancePaygMicrosDelta?: number
        setUsageBalanceSubscriptionMicros?: number | null
        status?: string | null
        subscriptionId?: string | null
        currentPlanId?: string | null
        selfHostPreorderedAtMs?: number | null
        updatedAtMs?: number
    }): Promise<boolean> {
        const rpcClient = this.deps.db as unknown as {
            rpc: (
                name: string,
                args: Record<string, unknown>,
            ) => Promise<{
                data: Array<{ applied: boolean; superseded: boolean }> | null
                error: unknown
            }>
        }
        const { data, error } = await rpcClient.rpc(
            'memex_apply_billing_webhook_entitlements',
            {
                p_provider: params.provider ?? 'stripe',
                p_event_key: params.eventKey,
                p_event_type: params.eventType,
                p_resource_id: params.resourceId,
                p_user_id: params.userId,
                p_product_id: params.productId,
                p_usage_balance_payg_micros_delta:
                    params.usageBalancePaygMicrosDelta ?? 0,
                p_set_usage_balance_subscription_micros:
                    params.setUsageBalanceSubscriptionMicros ?? null,
                p_status: params.status ?? null,
                p_lemonsqueezy_id: params.subscriptionId ?? null,
                p_current_plan_id: params.currentPlanId ?? null,
                p_updated_at_ms: params.updatedAtMs ?? null,
                p_self_host_preordered_at_ms:
                    params.selfHostPreorderedAtMs ?? null,
            },
        )
        if (error) {
            throw error
        }

        const result = data?.[0]
        if (!result) {
            throw new Error('Stripe entitlement fulfillment returned no result')
        }
        if (result.superseded) {
            this.deps.logger.warn(
                'Billing event predates the latest paid period; entitlements unchanged',
                { eventKey: params.eventKey },
            )
        }

        return result.applied
    }

    async setCreditPackFundingReversal(params: {
        provider: BillingWebhookProvider
        chargeId: string
        userId: string
        productId: string
        grantedMicros: number
        reversalKey: string
        cumulativeReversedMicros: number
        reason: 'refund' | 'dispute'
        updatedAtMs?: number
    }): Promise<{
        success: boolean
        reason: string
        chargeRecordId: string | null
        cumulativeReversedMicros: number
        usageBalancePaygMicros: number
        usageBalancePaygDeficitMicros: number
    }> {
        const rpcClient = this.deps.db as unknown as {
            rpc: (
                name: string,
                args: Record<string, unknown>,
            ) => Promise<{
                data: Array<{
                    success: boolean
                    reason: string
                    charge_record_id: string | null
                    cumulative_reversed_micros: number
                    usage_balance_payg_micros: number
                    usage_balance_payg_deficit_micros: number
                }> | null
                error: unknown
            }>
        }
        const { data, error } = await rpcClient.rpc(
            'memex_set_credit_pack_funding_reversal',
            {
                p_provider: params.provider,
                p_charge_id: params.chargeId,
                p_user_id: params.userId,
                p_product_id: params.productId,
                p_granted_micros: params.grantedMicros,
                p_reversal_key: params.reversalKey,
                p_cumulative_reversed_micros: params.cumulativeReversedMicros,
                p_reason: params.reason,
                p_updated_at_ms: params.updatedAtMs ?? Date.now(),
            },
        )
        if (error) {
            throw error
        }

        const result = data?.[0]
        if (!result) {
            throw new Error('Credit-pack funding reversal returned no result')
        }

        return {
            success: result.success,
            reason: result.reason,
            chargeRecordId: result.charge_record_id,
            cumulativeReversedMicros: Number(result.cumulative_reversed_micros),
            usageBalancePaygMicros: Number(result.usage_balance_payg_micros),
            usageBalancePaygDeficitMicros: Number(
                result.usage_balance_payg_deficit_micros,
            ),
        }
    }

    async claimBillingWebhookEvent(params: {
        provider: BillingWebhookProvider
        eventKey: string
        eventType: string
        resourceId?: string | null
        userId?: string | null
        productId?: string | null
        processedAt: string
    }): Promise<boolean> {
        const { error } = await this.deps.db
            .from('billing_webhook_events')
            .insert({
                provider: params.provider,
                event_key: params.eventKey,
                event_type: params.eventType,
                resource_id: params.resourceId ?? null,
                user_id: params.userId ?? null,
                product_id: params.productId ?? null,
                processed_at: params.processedAt,
            })

        if (!error) {
            return true
        }
        if ((error as PostgresErrorLike).code === '23505') {
            return false
        }
        throw error
    }

    async releaseBillingWebhookEventClaim(params: {
        provider: BillingWebhookProvider
        eventKey: string
    }): Promise<void> {
        const { error } = await this.deps.db
            .from('billing_webhook_events')
            .delete()
            .eq('provider', params.provider)
            .eq('event_key', params.eventKey)
        if (error) {
            throw error
        }
    }

    async getStripeCustomerId(userId: string): Promise<string | null> {
        const { data, error } = await this.deps.db
            .from('stripe_customers')
            .select('stripe_customer_id')
            .eq('user_id', userId)
            .maybeSingle()
        if (error) {
            throw error
        }
        return data?.stripe_customer_id ?? null
    }

    /** Stores the customer unless the user already has one, and returns the stored one. */
    async saveStripeCustomerId(params: {
        userId: string
        stripeCustomerId: string
    }): Promise<string> {
        const { error } = await this.deps.db.from('stripe_customers').upsert(
            {
                user_id: params.userId,
                stripe_customer_id: params.stripeCustomerId,
            },
            { onConflict: 'user_id', ignoreDuplicates: true },
        )
        if (error) {
            throw error
        }
        const storedCustomerId = await this.getStripeCustomerId(params.userId)
        if (!storedCustomerId) {
            throw new Error('Stripe customer was not stored')
        }
        return storedCustomerId
    }

    async getContentEntityType(entityId: string): Promise<string | null> {
        const { data, error } = await this.deps.db
            .from('content_entities')
            .select('type')
            .eq('id', entityId)
            .single()
        if (error) {
            throw error
        }
        return data?.type ?? null
    }

    private rpc<Row>(
        name: string,
        args: Record<string, unknown>,
    ): RpcResponse<Row> {
        const client = this.deps.db as unknown as {
            rpc: (
                fn: string,
                params: Record<string, unknown>,
            ) => RpcResponse<Row>
        }
        return client.rpc(name, args)
    }

    async getModelCreditBalance(
        userId?: string,
    ): Promise<ModelCreditBalanceRpcRow> {
        return this.single(
            this.rpc('memex_get_model_credit_balance', {
                p_user_id: userId ?? null,
            }),
            'Model-credit balance',
        )
    }

    async getModelCreditActivity(userId: string): Promise<ModelCreditActivity> {
        const [actionsResult, fundingResult] = await Promise.all([
            this.deps.db
                .from('ai_action_authorizations')
                .select(
                    'user_action_id, model_mode, model_id, funding_source, status, fixed_charge_micros, cumulative_provider_cost_usd, cumulative_model_credit_debit_micros, created_at',
                )
                .eq('user_id', userId)
                .order('created_at', { ascending: false })
                .limit(50),
            this.deps.db
                .from('model_credit_funding_lots')
                .select(
                    'id, amount_micros, remaining_micros, reversed_micros, status, created_at',
                )
                .eq('user_id', userId)
                .order('created_at', { ascending: false })
                .limit(50),
        ])

        if (actionsResult.error) throw actionsResult.error
        if (fundingResult.error) throw fundingResult.error

        return {
            actions: (actionsResult.data ?? []).map((row) => ({
                userActionId: row.user_action_id,
                modelMode: row.model_mode as 'auto' | 'custom',
                modelId: row.model_id,
                fundingSource: row.funding_source as 'prepaid' | 'byok' | null,
                status: row.status as AiActionAuthorizationStatus,
                fixedChargeMicros: Number(row.fixed_charge_micros),
                providerCostUsd: String(row.cumulative_provider_cost_usd),
                modelCreditDebitMicros: Number(
                    row.cumulative_model_credit_debit_micros,
                ),
                createdAt: row.created_at,
            })),
            fundingLots: (fundingResult.data ?? []).map((row) => ({
                fundingLotId: row.id,
                amountMicros: Number(row.amount_micros),
                remainingMicros: Number(row.remaining_micros),
                reversedMicros: Number(row.reversed_micros),
                status: row.status as
                    | 'available'
                    | 'partially_reversed'
                    | 'reversed',
                createdAt: row.created_at,
            })),
        }
    }

    async grantModelCredits(params: {
        userId: string
        provider: string
        fundingKey: string
        providerPaymentId?: string | null
        amountMicros: number
        metadata?: Record<string, unknown> | null
    }): Promise<ModelCreditFundingRpcRow> {
        return this.single(
            this.rpc('memex_grant_model_credits', {
                p_user_id: params.userId,
                p_provider: params.provider,
                p_funding_key: params.fundingKey,
                p_provider_payment_id: params.providerPaymentId ?? null,
                p_amount_micros: params.amountMicros,
                p_metadata: params.metadata ?? {},
            }),
            'Model-credit grant',
        )
    }

    async setFundingReversal(params: {
        provider: string
        fundingKey: string
        reversalKey: string
        cumulativeReversedMicros: number
        reason: 'refund' | 'dispute'
    }): Promise<ModelCreditReversalRpcRow> {
        return this.single(
            this.rpc('memex_set_model_credit_funding_reversal', {
                p_provider: params.provider,
                p_funding_key: params.fundingKey,
                p_reversal_key: params.reversalKey,
                p_cumulative_reversed_micros: params.cumulativeReversedMicros,
                p_reason: params.reason,
            }),
            'Model-credit funding reversal',
        )
    }

    private async single<Row>(
        pending: RpcResponse<Row>,
        label: string,
    ): Promise<Row> {
        const { data, error } = await pending
        if (error) throw error
        const row = data?.[0]
        if (!row) throw new Error(`${label} RPC returned no data`)
        return row
    }
}
