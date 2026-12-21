import { type FunctionHandlerDeps } from './save-content-entity-shared'

export async function waitForContentEntityVisibility(params: {
    deps: { storage: Pick<FunctionHandlerDeps['storage'], 'pageInteractions'> }
    contentEntityId: string
}): Promise<void> {
    for (let attempt = 0; attempt < 10; attempt += 1) {
        if (
            await params.deps.storage.pageInteractions.contentEntityExists(
                params.contentEntityId,
            )
        ) {
            return
        }

        await new Promise((resolve) => setTimeout(resolve, 50))
    }
}
