import type { AiBillingWorkflow } from '../../../functions/types'
import {
    getContentProcessingBillingContext,
    getRequestUserActionBillingContext,
} from './direct-open-router-billing'

export function createAiBillingWorkflow(config: {
    expectedServiceToken: string
}): AiBillingWorkflow {
    return {
        getRequestUserActionBillingContext: (params) =>
            getRequestUserActionBillingContext({
                ...params,
                expectedServiceToken: config.expectedServiceToken,
            }),
        getContentProcessingBillingContext,
    }
}
