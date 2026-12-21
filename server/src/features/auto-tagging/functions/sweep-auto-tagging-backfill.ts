import type {
    SweepAutoTaggingBackfillInput,
    SweepAutoTaggingBackfillOutput,
} from '@app/common/features/auto-tagging/types'
import type { FunctionHandlerOptions } from '../../../functions/types'
import { backgroundWorkerServiceAuth } from '../../../functions/background-worker-service-auth'
import { sweepAutoTaggingBackfill } from '../logic/backfill'

export const sweepAutoTaggingBackfillOptions: FunctionHandlerOptions = {
    requiresAuth: false,
    serviceAuth: backgroundWorkerServiceAuth,
}

export { sweepAutoTaggingBackfill }

export type { SweepAutoTaggingBackfillInput, SweepAutoTaggingBackfillOutput }
