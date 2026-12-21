import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { Effect } from 'effect'
import type {
    StripeCreditPackCharge,
    StripeModelCreditPaymentContext,
    StripeSavedCard,
    StripeSavedCardChargeResult,
    StripeServiceInterface,
} from './index'
import {
    createStripeAgenticPayment,
    type StripeAgenticPaymentOptions,
} from './stripe-agentic-payment'
import {
    STRIPE_MODEL_CREDIT_METADATA_KEYS,
    STRIPE_MODEL_CREDIT_TOP_UP_KIND,
} from './stripe-model-credit-metadata'
import {
    escapeStripeSearchString,
    normalizeStripePriceId,
    ONGOING_STRIPE_SUBSCRIPTION_STATUSES,
    parseStripeErrorMessage,
    STRIPE_API_VERSION,
    STRIPE_REQUEST_TIMEOUT_MS,
    type StripeCardErrorResponse,
    type StripeChargeResponse,
    type StripeCheckoutSessionLineItemsResponse,
    type StripeCheckoutSessionResponse,
    type StripeCustomerListResponse,
    type StripeCustomerResponse,
    type StripeDisputeResponse,
    type StripePaymentIntentResponse,
    type StripePaymentMethodListResponse,
    type StripePriceResponse,
    type StripeSubscriptionResponse,
    type StripeSubscriptionSearchResponse,
} from './stripe-api-helpers'

export class StripeService implements StripeServiceInterface {
    successRedirectUrl: string
    cancelRedirectUrl: string

    constructor(
        private readonly config: {
            secretKey: string
            webAppOrigin: string
            logger: LoggerServiceInterface
        },
    ) {
        this.successRedirectUrl = `${config.webAppOrigin}/upgradeSuccessful`
        this.cancelRedirectUrl = `${config.webAppOrigin}/dashboard?pricing=1`
    }

    isConfigured(): boolean {
        return this.config.secretKey.trim().length > 0
    }

    private get authHeader() {
        return {
            Authorization: `Bearer ${this.config.secretKey}`,
        }
    }

    private async fetchStripeJson<T>(
        path: string,
        init?: RequestInit,
    ): Promise<T> {
        const response = await fetch(`https://api.stripe.com/v1/${path}`, {
            ...init,
            signal:
                init?.signal ?? AbortSignal.timeout(STRIPE_REQUEST_TIMEOUT_MS),
        })

        if (!response.ok) {
            const errorText = await response.text()
            throw new Error(
                `Stripe API error: ${response.status} ${response.statusText} ${errorText}`,
            )
        }

        return (await response.json()) as T
    }

    private async createCheckoutSession(
        body: URLSearchParams,
        options: {
            idempotencyKey?: string
            stripeVersion?: string
        } = {},
    ): Promise<{ checkoutUrl: string }> {
        const headers: Record<string, string> = {
            ...this.authHeader,
            'Content-Type': 'application/x-www-form-urlencoded',
        }
        if (options.idempotencyKey?.trim()) {
            headers['Idempotency-Key'] = options.idempotencyKey.trim()
        }
        if (options.stripeVersion) {
            headers['Stripe-Version'] = options.stripeVersion
        }

        const response = await fetch(
            'https://api.stripe.com/v1/checkout/sessions',
            {
                method: 'POST',
                headers,
                body: body.toString(),
                signal: AbortSignal.timeout(STRIPE_REQUEST_TIMEOUT_MS),
            },
        )

        if (!response.ok) {
            const errorText = await response.text()
            const errorMessage = parseStripeErrorMessage({
                status: response.status,
                statusText: response.statusText,
                responseText: errorText,
            })
            this.config.logger.error('Stripe API error', {
                status: response.status,
                statusText: response.statusText,
            })
            throw new Error(errorMessage)
        }

        const data = (await response.json()) as StripeCheckoutSessionResponse
        if (!data.url) {
            this.config.logger.error(
                'No checkout URL in Stripe session response',
            )
            throw new Error('No checkout URL returned from Stripe')
        }

        return { checkoutUrl: data.url }
    }

    private async fetchStripePrice(
        priceId: string,
    ): Promise<StripePriceResponse> {
        return this.fetchStripeJson<StripePriceResponse>(
            `prices/${encodeURIComponent(priceId)}`,
            {
                method: 'GET',
                headers: this.authHeader,
            },
        )
    }

    private async searchOngoingSubscriptionIdsByUserId(
        userId: string,
    ): Promise<string[]> {
        const normalizedUserId = userId.trim()
        if (!normalizedUserId) {
            throw new Error('userId must be provided')
        }

        const subscriptionIds = new Set<string>()
        let nextPage: string | null | undefined

        do {
            const searchParams = new URLSearchParams()
            searchParams.set(
                'query',
                `metadata["user_id"]:"${escapeStripeSearchString(normalizedUserId)}"`,
            )
            searchParams.set('limit', '100')
            if (nextPage) {
                searchParams.set('page', nextPage)
            }

            const payload =
                await this.fetchStripeJson<StripeSubscriptionSearchResponse>(
                    `subscriptions/search?${searchParams.toString()}`,
                    {
                        method: 'GET',
                        headers: {
                            ...this.authHeader,
                            'Stripe-Version': STRIPE_API_VERSION,
                        },
                    },
                )

            for (const subscription of payload.data ?? []) {
                if (
                    subscription.id?.startsWith('sub_') &&
                    subscription.status &&
                    ONGOING_STRIPE_SUBSCRIPTION_STATUSES.has(
                        subscription.status,
                    )
                ) {
                    subscriptionIds.add(subscription.id)
                }
            }

            nextPage =
                payload.has_more === true && payload.next_page
                    ? payload.next_page
                    : null
        } while (nextPage)

        return Array.from(subscriptionIds)
    }

    private async cancelSubscription(subscriptionId: string): Promise<void> {
        const normalizedSubscriptionId = subscriptionId.trim()
        if (!normalizedSubscriptionId) {
            throw new Error('subscriptionId must be provided')
        }

        await this.fetchStripeJson<unknown>(
            `subscriptions/${encodeURIComponent(normalizedSubscriptionId)}`,
            {
                method: 'DELETE',
                headers: {
                    ...this.authHeader,
                    'Stripe-Version': STRIPE_API_VERSION,
                },
            },
        )
    }

    async cancelUserSubscriptions(options: {
        userId: string
        subscriptionId?: string | null
    }): Promise<void> {
        const subscriptionIds = new Set(
            await this.searchOngoingSubscriptionIdsByUserId(options.userId),
        )
        const knownSubscriptionId = options.subscriptionId?.trim()
        if (knownSubscriptionId?.startsWith('sub_')) {
            subscriptionIds.add(knownSubscriptionId)
        }

        await Promise.all(
            Array.from(subscriptionIds).map((subscriptionId) =>
                this.cancelSubscription(subscriptionId),
            ),
        )
    }

    async hasCustomerWithEmail(email: string): Promise<boolean> {
        const normalizedEmail = email.trim().toLowerCase()
        if (!normalizedEmail) {
            return false
        }

        const searchParams = new URLSearchParams()
        searchParams.set('email', normalizedEmail)
        searchParams.set('limit', '1')
        const customers =
            await this.fetchStripeJson<StripeCustomerListResponse>(
                `customers?${searchParams.toString()}`,
                {
                    method: 'GET',
                    headers: {
                        ...this.authHeader,
                        'Stripe-Version': STRIPE_API_VERSION,
                    },
                },
            )
        return (
            customers.data?.some((customer) =>
                customer.id?.startsWith('cus_'),
            ) === true
        )
    }

    async listCustomerEmails(): Promise<Set<string>> {
        const emails = new Set<string>()
        let startingAfter: string | null = null

        do {
            const searchParams = new URLSearchParams()
            searchParams.set('limit', '100')
            if (startingAfter) {
                searchParams.set('starting_after', startingAfter)
            }
            const customers =
                await this.fetchStripeJson<StripeCustomerListResponse>(
                    `customers?${searchParams.toString()}`,
                    {
                        method: 'GET',
                        headers: {
                            ...this.authHeader,
                            'Stripe-Version': STRIPE_API_VERSION,
                        },
                    },
                )
            for (const customer of customers.data ?? []) {
                const email = customer.email?.trim().toLowerCase()
                if (email) emails.add(email)
            }
            const lastCustomer = customers.data?.at(-1)
            startingAfter =
                customers.has_more === true && lastCustomer?.id
                    ? lastCustomer.id
                    : null
        } while (startingAfter)

        return emails
    }

    async createCheckout(options: {
        userId: string
        variantId: string | number
        productId?: string | number
        email?: string
        customerId?: string
        customData?: Record<string, string>
        idempotencyKey?: string
        discountCode?: string
        creditPack?: {
            name: string
            amountCents: number
            stripePriceId?: string
        }
    }): Promise<{ checkoutUrl: string }> {
        const {
            userId,
            variantId,
            email,
            customerId,
            customData = {},
            idempotencyKey,
            discountCode,
            creditPack,
        } = options
        const priceId = String(variantId).trim()
        if (!priceId) {
            throw new Error('variantId must be a non-empty Stripe price id')
        }

        const price = creditPack ? null : await this.fetchStripePrice(priceId)
        const mode = price?.recurring != null ? 'subscription' : 'payment'
        const metadata: Record<string, string> = {
            user_id: userId,
            price_id: priceId,
            ...customData,
        }
        if (idempotencyKey) {
            metadata.idempotency_key = idempotencyKey
        }

        const body = new URLSearchParams()
        body.set('mode', mode)
        if (creditPack?.stripePriceId) {
            body.set('line_items[0][price]', creditPack.stripePriceId)
            body.set('adaptive_pricing[enabled]', 'false')
        } else if (creditPack) {
            body.set('line_items[0][price_data][currency]', 'usd')
            body.set(
                'line_items[0][price_data][unit_amount]',
                String(creditPack.amountCents),
            )
            body.set(
                'line_items[0][price_data][product_data][name]',
                creditPack.name,
            )
            body.set('adaptive_pricing[enabled]', 'false')
        } else {
            body.set('line_items[0][price]', priceId)
        }
        body.set('line_items[0][quantity]', '1')
        body.set('success_url', this.successRedirectUrl)
        body.set('cancel_url', this.cancelRedirectUrl)
        body.set('client_reference_id', userId)
        if (customerId) {
            body.set('customer', customerId)
        } else if (email?.trim()) {
            body.set('customer_email', email.trim())
        }
        for (const [key, value] of Object.entries(metadata)) {
            body.set(`metadata[${key}]`, value)
        }
        if (customerId && mode === 'payment') {
            body.set('payment_intent_data[setup_future_usage]', 'off_session')
        }

        if (mode === 'subscription') {
            for (const [key, value] of Object.entries(metadata)) {
                body.set(`subscription_data[metadata][${key}]`, value)
            }
        } else {
            for (const [key, value] of Object.entries(metadata)) {
                body.set(`payment_intent_data[metadata][${key}]`, value)
            }
        }

        const normalizedDiscountCode = discountCode?.trim()
        if (!creditPack && normalizedDiscountCode) {
            body.set('discounts[0][coupon]', normalizedDiscountCode)
        } else if (!creditPack) {
            body.set('allow_promotion_codes', 'true')
        }

        return this.createCheckoutSession(body, {
            idempotencyKey,
            ...(creditPack ? { stripeVersion: STRIPE_API_VERSION } : {}),
        })
    }

    async createModelCreditCheckout(options: {
        userId: string
        email?: string
        purchaseId: string
        creditAmountMicros: number
    }): Promise<{ checkoutUrl: string }> {
        const userId = options.userId.trim()
        const purchaseId = options.purchaseId.trim()
        const creditAmountMicros = options.creditAmountMicros
        const unitAmountCents = creditAmountMicros / 10_000

        if (!userId) {
            throw new Error('userId must be provided')
        }
        if (!purchaseId) {
            throw new Error('purchaseId must be provided')
        }
        if (
            !Number.isSafeInteger(creditAmountMicros) ||
            !Number.isSafeInteger(unitAmountCents) ||
            unitAmountCents <= 0
        ) {
            throw new Error(
                'creditAmountMicros must be a positive whole number of USD cents',
            )
        }

        const metadata: Record<string, string> = {
            [STRIPE_MODEL_CREDIT_METADATA_KEYS.kind]:
                STRIPE_MODEL_CREDIT_TOP_UP_KIND,
            [STRIPE_MODEL_CREDIT_METADATA_KEYS.userId]: userId,
            [STRIPE_MODEL_CREDIT_METADATA_KEYS.purchaseId]: purchaseId,
            [STRIPE_MODEL_CREDIT_METADATA_KEYS.creditAmountMicros]:
                String(creditAmountMicros),
        }
        const body = new URLSearchParams()
        body.set('mode', 'payment')
        body.set('line_items[0][quantity]', '1')
        body.set('line_items[0][price_data][currency]', 'usd')
        body.set(
            'line_items[0][price_data][unit_amount]',
            String(unitAmountCents),
        )
        body.set('line_items[0][price_data][tax_behavior]', 'exclusive')
        body.set(
            'line_items[0][price_data][product_data][name]',
            'Memex model credits',
        )
        body.set(
            'line_items[0][price_data][product_data][description]',
            `$${unitAmountCents / 100} in prepaid model credits`,
        )
        body.set('automatic_tax[enabled]', 'true')
        body.set('adaptive_pricing[enabled]', 'false')
        body.set('allow_promotion_codes', 'false')
        body.set('success_url', this.successRedirectUrl)
        body.set('cancel_url', this.cancelRedirectUrl)
        body.set('client_reference_id', userId)
        if (options.email?.trim()) {
            body.set('customer_email', options.email.trim())
        }
        for (const [key, value] of Object.entries(metadata)) {
            body.set(`metadata[${key}]`, value)
            body.set(`payment_intent_data[metadata][${key}]`, value)
        }

        return this.createCheckoutSession(body, {
            idempotencyKey: `model-credit-topup:${userId}:${purchaseId}`,
            stripeVersion: STRIPE_API_VERSION,
        })
    }

    async getModelCreditPaymentContextForCharge(
        chargeId: string,
    ): Promise<StripeModelCreditPaymentContext | null> {
        const normalizedChargeId = chargeId.trim()
        if (!normalizedChargeId) {
            throw new Error('chargeId must be provided')
        }

        const charge = await this.fetchStripeJson<StripeChargeResponse>(
            `charges/${encodeURIComponent(normalizedChargeId)}`,
            {
                method: 'GET',
                headers: {
                    ...this.authHeader,
                    'Stripe-Version': STRIPE_API_VERSION,
                },
            },
        )
        const metadata = charge.metadata
        if (
            metadata?.[STRIPE_MODEL_CREDIT_METADATA_KEYS.kind] !==
            STRIPE_MODEL_CREDIT_TOP_UP_KIND
        ) {
            return null
        }

        const resolvedChargeId = charge.id?.trim()
        const chargeAmountCents = charge.amount
        const refundedAmountCents = charge.amount_refunded
        const currency = charge.currency?.trim().toLowerCase()
        const userId =
            metadata[STRIPE_MODEL_CREDIT_METADATA_KEYS.userId]?.trim()
        const purchaseId =
            metadata[STRIPE_MODEL_CREDIT_METADATA_KEYS.purchaseId]?.trim()
        const creditAmountMicros = Number(
            metadata[STRIPE_MODEL_CREDIT_METADATA_KEYS.creditAmountMicros],
        )
        if (
            !resolvedChargeId ||
            typeof chargeAmountCents !== 'number' ||
            !Number.isSafeInteger(chargeAmountCents) ||
            chargeAmountCents <= 0 ||
            typeof refundedAmountCents !== 'number' ||
            !Number.isSafeInteger(refundedAmountCents) ||
            refundedAmountCents < 0 ||
            refundedAmountCents > chargeAmountCents ||
            !currency ||
            !userId ||
            !purchaseId ||
            !Number.isSafeInteger(creditAmountMicros) ||
            creditAmountMicros <= 0
        ) {
            throw new Error(
                `Stripe charge "${normalizedChargeId}" has invalid model-credit metadata`,
            )
        }

        return {
            chargeId: resolvedChargeId,
            chargeAmountCents,
            refundedAmountCents,
            currency,
            userId,
            purchaseId,
            creditAmountMicros,
        }
    }

    async getCreditPackCharge(
        chargeId: string,
    ): Promise<StripeCreditPackCharge | null> {
        const normalizedChargeId = chargeId.trim()
        if (!normalizedChargeId) {
            throw new Error('chargeId must be provided')
        }

        const charge = await this.fetchStripeJson<StripeChargeResponse>(
            `charges/${encodeURIComponent(normalizedChargeId)}`,
            {
                method: 'GET',
                headers: {
                    ...this.authHeader,
                    'Stripe-Version': STRIPE_API_VERSION,
                },
            },
        )
        const metadata = charge.metadata
        if (
            metadata?.[STRIPE_MODEL_CREDIT_METADATA_KEYS.kind] ===
            STRIPE_MODEL_CREDIT_TOP_UP_KIND
        ) {
            return null
        }

        return {
            requestedChargeId: normalizedChargeId,
            chargeId: charge.id,
            chargeAmountCents: charge.amount,
            refundedAmountCents: charge.amount_refunded,
            currency: charge.currency,
            priceId: metadata?.price_id,
            userId: metadata?.user_id,
        }
    }

    async getDisputeContext(disputeId: string): Promise<{
        disputeId: string
        chargeId: string
        amountCents: number
        currency: string
        status: string
    }> {
        const normalizedDisputeId = disputeId.trim()
        if (!normalizedDisputeId) {
            throw new Error('disputeId must be provided')
        }
        const dispute = await this.fetchStripeJson<StripeDisputeResponse>(
            `disputes/${encodeURIComponent(normalizedDisputeId)}`,
            {
                method: 'GET',
                headers: {
                    ...this.authHeader,
                    'Stripe-Version': STRIPE_API_VERSION,
                },
            },
        )
        const chargeId = normalizeStripePriceId(dispute.charge)
        const amountCents = dispute.amount
        const currency = dispute.currency?.trim().toLowerCase() ?? ''
        const status = dispute.status?.trim() ?? ''
        if (
            !dispute.id ||
            !chargeId ||
            !Number.isSafeInteger(amountCents) ||
            (amountCents ?? 0) <= 0 ||
            !currency ||
            !status
        ) {
            throw new Error('Stripe dispute response is incomplete')
        }
        return {
            disputeId: dispute.id,
            chargeId,
            amountCents: amountCents!,
            currency,
            status,
        }
    }

    createAgenticPayment(
        options: StripeAgenticPaymentOptions,
    ): Effect.Effect<{ paymentIntentId: string; status: string }, unknown> {
        return createStripeAgenticPayment({
            authHeader: this.authHeader,
            logger: this.config.logger,
            options,
        })
    }

    async createCustomer(options: {
        userId: string
        email?: string
    }): Promise<string> {
        const body = new URLSearchParams()
        if (options.email?.trim()) {
            body.set('email', options.email.trim())
        }
        body.set('metadata[user_id]', options.userId)
        const customer = await this.fetchStripeJson<StripeCustomerResponse>(
            'customers',
            {
                method: 'POST',
                headers: {
                    ...this.authHeader,
                    'Content-Type': 'application/x-www-form-urlencoded',
                    'Stripe-Version': STRIPE_API_VERSION,
                    'Idempotency-Key': `stripe-customer:${options.userId}`,
                },
                body: body.toString(),
            },
        )
        if (!customer.id?.startsWith('cus_')) {
            throw new Error('Invalid customer response from Stripe')
        }
        return customer.id
    }

    /** The card saved most recently to the customer, or null when none is saved. */
    async getSavedCard(customerId: string): Promise<StripeSavedCard | null> {
        const paymentMethods =
            await this.fetchStripeJson<StripePaymentMethodListResponse>(
                `customers/${encodeURIComponent(customerId)}/payment_methods?type=card&limit=1`,
                {
                    method: 'GET',
                    headers: {
                        ...this.authHeader,
                        'Stripe-Version': STRIPE_API_VERSION,
                    },
                },
            )
        const paymentMethod = paymentMethods.data?.[0]
        if (!paymentMethod?.id || !paymentMethod.card?.last4) {
            return null
        }
        return {
            paymentMethodId: paymentMethod.id,
            brand: paymentMethod.card.brand ?? 'card',
            last4: paymentMethod.card.last4,
        }
    }

    /**
     * Charges a saved card while the user is not on a Stripe page. A card
     * error (a decline, or a bank that asks for a check) comes back as
     * `card-error`; every other failure throws.
     */
    async chargeSavedCard(options: {
        customerId: string
        paymentMethodId: string
        amountCents: number
        metadata: Record<string, string>
        idempotencyKey: string
    }): Promise<StripeSavedCardChargeResult> {
        const body = new URLSearchParams()
        body.set('amount', String(options.amountCents))
        body.set('currency', 'usd')
        body.set('customer', options.customerId)
        body.set('payment_method', options.paymentMethodId)
        body.set('off_session', 'true')
        body.set('confirm', 'true')
        for (const [key, value] of Object.entries(options.metadata)) {
            body.set(`metadata[${key}]`, value)
        }

        const response = await fetch(
            'https://api.stripe.com/v1/payment_intents',
            {
                method: 'POST',
                headers: {
                    ...this.authHeader,
                    'Content-Type': 'application/x-www-form-urlencoded',
                    'Stripe-Version': STRIPE_API_VERSION,
                    'Idempotency-Key': options.idempotencyKey,
                },
                body: body.toString(),
                signal: AbortSignal.timeout(STRIPE_REQUEST_TIMEOUT_MS),
            },
        )
        const responseText = await response.text()
        if (!response.ok) {
            let cardError: StripeCardErrorResponse['error'] | undefined
            try {
                cardError = (
                    JSON.parse(responseText) as StripeCardErrorResponse
                ).error
            } catch {
                cardError = undefined
            }
            if (cardError?.type === 'card_error') {
                return {
                    status: 'card-error',
                    message:
                        cardError.message?.trim() ||
                        'Your bank did not accept the payment',
                }
            }
            throw new Error(
                `Stripe API error: ${response.status} ${response.statusText} ${responseText}`,
            )
        }

        const paymentIntent = JSON.parse(
            responseText,
        ) as StripePaymentIntentResponse
        if (!paymentIntent.id || paymentIntent.status !== 'succeeded') {
            throw new Error(
                `Stripe payment ${paymentIntent.id ?? ''} ended with status ${paymentIntent.status ?? 'unknown'}`,
            )
        }
        return { status: 'succeeded', paymentIntentId: paymentIntent.id }
    }

    async getCheckoutSessionPriceIds(sessionId: string): Promise<string[]> {
        const payload =
            await this.fetchStripeJson<StripeCheckoutSessionLineItemsResponse>(
                `checkout/sessions/${encodeURIComponent(sessionId)}/line_items?limit=10`,
                {
                    method: 'GET',
                    headers: this.authHeader,
                },
            )

        return Array.from(
            new Set(
                (payload.data ?? [])
                    .map((item) => normalizeStripePriceId(item.price))
                    .filter((value): value is string => value != null),
            ),
        )
    }

    async getSubscriptionPriceIds(subscriptionId: string): Promise<string[]> {
        const payload = await this.fetchStripeJson<StripeSubscriptionResponse>(
            `subscriptions/${encodeURIComponent(subscriptionId)}`,
            {
                method: 'GET',
                headers: this.authHeader,
            },
        )

        return Array.from(
            new Set(
                (payload.items?.data ?? [])
                    .map((item) => normalizeStripePriceId(item.price))
                    .filter((value): value is string => value != null),
            ),
        )
    }

    async createBillingPortalSession(options: {
        subscriptionId: string
        returnUrl: string
    }): Promise<{ portalUrl: string }> {
        const subscription =
            await this.fetchStripeJson<StripeSubscriptionResponse>(
                `subscriptions/${encodeURIComponent(options.subscriptionId)}`,
                {
                    method: 'GET',
                    headers: this.authHeader,
                },
            )
        const customerId =
            typeof subscription.customer === 'string'
                ? subscription.customer
                : subscription.customer?.id

        if (!customerId?.trim()) {
            throw new Error('Stripe subscription has no customer')
        }

        const body = new URLSearchParams({
            customer: customerId,
            return_url: options.returnUrl,
        })
        const session =
            await this.fetchStripeJson<StripeCheckoutSessionResponse>(
                'billing_portal/sessions',
                {
                    method: 'POST',
                    headers: {
                        ...this.authHeader,
                        'Content-Type': 'application/x-www-form-urlencoded',
                    },
                    body: body.toString(),
                },
            )

        if (!session.url) {
            throw new Error('No billing portal URL returned from Stripe')
        }

        return { portalUrl: session.url }
    }

    async getSubscriptionUserId(
        subscriptionId: string,
    ): Promise<string | null> {
        const payload = await this.fetchStripeJson<StripeSubscriptionResponse>(
            `subscriptions/${encodeURIComponent(subscriptionId)}`,
            {
                method: 'GET',
                headers: this.authHeader,
            },
        )

        const userId = payload.metadata?.user_id
        return typeof userId === 'string' && userId.trim().length > 0
            ? userId.trim()
            : null
    }
}
