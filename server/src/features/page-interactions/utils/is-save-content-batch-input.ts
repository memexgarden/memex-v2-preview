import {
    type SaveContentBatchInput,
    type SaveContentFunctionInput,
} from './save-content-entity-shared'

export function isSaveContentBatchInput(
    payload: SaveContentFunctionInput,
): payload is SaveContentBatchInput {
    return Array.isArray((payload as SaveContentBatchInput).items)
}
