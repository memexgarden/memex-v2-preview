export interface EntitlementsFunctionWorkflowDeps {
    agentCreateUserWorkflow: {
        serviceToken: string
        logic: Pick<
            import('../features/entitlements/logic/agent-create-user-logic').AgentCreateUserLogic,
            'create'
        >
    }
    availablePlansWorkflow: {
        getAvailablePlans: () => Promise<
            import('@app/common/features/entitlements/types').AvailablePlansOutput
        >
    }
    billingPortalWorkflow: Pick<
        import('../features/entitlements/logic/entitlements-billing-portal-logic').EntitlementsBillingPortalLogic,
        'createBillingPortalSession'
    >
    billingSummaryWorkflow: Pick<
        import('../features/entitlements/logic/entitlements-billing-summary-logic').EntitlementsBillingSummaryLogic,
        'getCurrentBillingSummary'
    >
    checkoutWorkflow: {
        checkout: (
            ...args: Parameters<
                import('../features/entitlements/logic/entitlements-checkout-logic').EntitlementsCheckoutLogic['checkout']
            >
        ) => Promise<import('../features/entitlements/types').CheckoutOutput>
        openCheckoutLink: (
            token: unknown,
        ) => Promise<
            import('../features/entitlements/types').OpenCheckoutLinkOutput
        >
        getSavedCard: import('../features/entitlements/logic/entitlements-checkout-logic').EntitlementsCheckoutLogic['getSavedCard']
    }
    mobilePurchaseWorkflow: Pick<
        import('../features/entitlements/logic/entitlements-mobile-purchase-logic').EntitlementsMobilePurchaseLogic,
        'restoreIOSPurchase' | 'syncMobilePurchase'
    >
    onboardingOfferWorkflow: {
        getOnboardingOfferDiscountCode: (
            params: Parameters<
                typeof import('../features/entitlements/logic/entitlements-checkout-logic').getOnboardingOfferDiscountCode
            >[0],
        ) => string | undefined
    }
    revenueCatWebhookWorkflow: {
        expectedToken: string
        logic: Pick<
            import('../features/entitlements/logic/entitlements-revenue-cat-webhook-logic').EntitlementsRevenueCatWebhookLogic,
            'process'
        >
    }
    stripeWebhookWorkflow: {
        webhookSecret: string
        logic: Pick<
            import('../features/entitlements/logic/entitlements-stripe-webhook-logic').EntitlementsStripeWebhookLogic,
            'process'
        >
    }
}
