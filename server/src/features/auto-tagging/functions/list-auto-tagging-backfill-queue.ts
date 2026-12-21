import type {
    ListAutoTaggingBackfillQueueInput,
    ListAutoTaggingBackfillQueueOutput,
} from '@app/common/features/auto-tagging/types'
import type { FunctionHandlerOptions } from '../../../functions/types'
import { listAutoTaggingBackfillQueue } from '../logic/backfill'

export const listAutoTaggingBackfillQueueOptions: FunctionHandlerOptions = {
    requiresAuth: true,
}

export { listAutoTaggingBackfillQueue }

export type {
    ListAutoTaggingBackfillQueueInput,
    ListAutoTaggingBackfillQueueOutput,
}
