import {
    type FunctionHandlerDeps,
    type SaveContentBatchResult,
    type SaveContentFunctionOutput,
    type UserSaveContentFunctionInput,
} from './save-content-entity-shared'

import { buildDemoSaveContentItemOutput } from './build-demo-save-content-item-output'
import { isSaveContentBatchInput } from './is-save-content-batch-input'

export function buildDemoSaveContentFunctionOutput(
    payload: UserSaveContentFunctionInput,
    deps: FunctionHandlerDeps,
): SaveContentFunctionOutput<UserSaveContentFunctionInput> {
    if (isSaveContentBatchInput(payload)) {
        return {
            results: payload.items.map((item): SaveContentBatchResult => {
                const result = buildDemoSaveContentItemOutput(item, deps)
                return {
                    ok: true,
                    entity: result.entity,
                    isNew: true,
                }
            }),
        }
    }

    return buildDemoSaveContentItemOutput(payload, deps)
}
