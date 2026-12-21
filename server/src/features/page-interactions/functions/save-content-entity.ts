import type { SaveContentFunctionInput } from '@app/common/features/page-interactions/cloud-functions/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import {
    getSaveContentUrls,
    withMemexGardenContent,
} from '../../content-api/functions/with-memex-garden-content'
import { saveContentEntityFunction as saveContentEntityLogicFunction } from '../logic/save-content-entity-logic'
export {
    replaySaveContentProcessingRequest,
    runQueuedSaveContentBulkImport,
    saveContentEntity,
    saveContentEntityWithProcessingRequest,
} from '../logic/save-content-entity-logic'

export const saveContentEntityFunction = ((
    payload: SaveContentFunctionInput,
    deps: FunctionHandlerDeps,
) =>
    withMemexGardenContent(deps, getSaveContentUrls(payload), () =>
        saveContentEntityLogicFunction(payload as never, deps),
    )) as typeof saveContentEntityLogicFunction

export const saveContentEntityOptions: FunctionHandlerOptions = {
    requiresAuth: true,
    // The Railway worker proves itself with its own shared token. The
    // service role key cannot serve here: the key a function sees differs from
    // the one the worker is configured with.
    serviceAuth: {
        envVar: 'BACKGROUND_WORKER_SERVICE_TOKEN',
        headerName: 'x-background-worker-token',
    },
}
