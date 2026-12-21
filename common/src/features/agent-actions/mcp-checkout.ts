import { z } from 'zod'
import { CREDIT_PACK_PLAN_IDS } from '../entitlements/plan-catalog'
import type { CreditPackPlanId } from '../entitlements/types'

export const MCP_CHECKOUT_INPUT_SCHEMA = {
    planId: z
        .enum(CREDIT_PACK_PLAN_IDS as [CreditPackPlanId, ...CreditPackPlanId[]])
        .describe('The credit pack to buy.'),
    payment: z
        .object({
            provider: z.literal('stripe'),
            sharedPaymentToken: z
                .string()
                .describe(
                    'A Stripe Shared Payment Token issued to Memex.Garden.',
                ),
        })
        .optional()
        .describe(
            'Charges this token right away. Without it the result is a payment link for the user to open.',
        ),
}
