import {
    type FunctionHandlerDeps,
    type SaveContentInput,
    type SaveContentOutput,
} from './save-content-entity-shared'

import { buildDemoSavedEntity } from './build-demo-saved-entity'

export function buildDemoSaveContentOutput(
    payload: SaveContentInput,
    deps: FunctionHandlerDeps,
): SaveContentOutput {
    const entity = buildDemoSavedEntity(payload.data, deps)
    return {
        entity,
        entities: [entity],
        isNew: true,
    }
}
