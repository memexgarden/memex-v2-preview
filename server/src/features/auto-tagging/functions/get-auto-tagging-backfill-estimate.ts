import type {
    GetAutoTaggingBackfillEstimateInput,
    GetAutoTaggingBackfillEstimateOutput,
} from '@app/common/features/auto-tagging/types'
import type { FunctionHandlerOptions } from '../../../functions/types'
import { getAutoTaggingBackfillEstimate } from '../logic/backfill'

export const getAutoTaggingBackfillEstimateOptions: FunctionHandlerOptions = {
    requiresAuth: true,
}

export { getAutoTaggingBackfillEstimate }

export type {
    GetAutoTaggingBackfillEstimateInput,
    GetAutoTaggingBackfillEstimateOutput,
}
