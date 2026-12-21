import { Effect } from 'effect'
import type { BillingCatalogConfig } from '../features/entitlements/billing-catalog'
import { EntitlementsCheckoutLogic } from '../features/entitlements/logic/entitlements-checkout-logic'
import type { UsersAccountLogic } from '../features/users/types'
import { getEnv } from '../utils/env'
import type { EntitlementsFunctionWorkflowDeps } from './entitlements-workflow-types'
import type { BackendLogicProps } from './types'

export function createCheckoutWorkflow(deps: {
    storage: BackendLogicProps<'entitlements', 'stripe'>['storage']
    services: BackendLogicProps<'entitlements', 'stripe'>['services']
    users: Pick<UsersAccountLogic, 'getUser' | 'getEntitlement'>
    catalog: BillingCatalogConfig
    webAppOrigin: string
}): EntitlementsFunctionWorkflowDeps['checkoutWorkflow'] {
    const logic = new EntitlementsCheckoutLogic({
        storage: deps.storage,
        services: deps.services,
        users: deps.users,
        catalog: deps.catalog,
        checkoutLink: {
            signingKey: getEnv('CHECKOUT_LINK_SIGNING_KEY').trim(),
            webAppOrigin: deps.webAppOrigin,
        },
    })

    return {
        checkout: (params) => Effect.runPromise(logic.checkout(params)),
        openCheckoutLink: (token) =>
            Effect.runPromise(logic.openCheckoutLink(token)),
        getSavedCard: (userId) => logic.getSavedCard(userId),
    }
}
