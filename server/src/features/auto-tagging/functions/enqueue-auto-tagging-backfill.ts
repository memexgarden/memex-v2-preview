import type {
    EnqueueAutoTaggingBackfillInput,
    EnqueueAutoTaggingBackfillOutput,
} from '@app/common/features/auto-tagging/types'
import type { FunctionHandlerOptions } from '../../../functions/types'
import { enqueueAutoTaggingBackfill } from '../logic/backfill'

export const enqueueAutoTaggingBackfillOptions: FunctionHandlerOptions = {
    requiresAuth: true,
}

export { enqueueAutoTaggingBackfill }

export type {
    EnqueueAutoTaggingBackfillInput,
    EnqueueAutoTaggingBackfillOutput,
}
