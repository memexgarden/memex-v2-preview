import { type FunctionHandlerDeps } from './save-content-entity-shared'

export function assertAuthenticatedSaveContentRequest(
    deps: FunctionHandlerDeps,
): void {
    if (!deps.userId) {
        throw new Error('Authentication required')
    }
}
