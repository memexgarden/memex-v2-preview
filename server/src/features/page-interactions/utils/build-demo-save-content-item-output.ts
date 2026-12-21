import {
    type FunctionHandlerDeps,
    type SaveContentItemInput,
    type SaveContentOutput,
    type SaveContentUrlOutput,
} from './save-content-entity-shared'

import { buildDemoSaveContentOutput } from './build-demo-save-content-output'
import { buildDemoSaveContentUrlOutput } from './build-demo-save-content-url-output'
import { isSaveContentUrlInput } from './is-save-content-url-input'

export function buildDemoSaveContentItemOutput(
    payload: SaveContentItemInput,
    deps: FunctionHandlerDeps,
): SaveContentOutput | SaveContentUrlOutput {
    return isSaveContentUrlInput(payload)
        ? buildDemoSaveContentUrlOutput(payload, deps)
        : buildDemoSaveContentOutput(payload, deps)
}
