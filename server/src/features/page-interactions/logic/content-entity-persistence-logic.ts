import type { BackendStorageModules } from '~/storage/types'

type PageInteractionsStorage = BackendStorageModules['pageInteractions']

export class ContentEntityPersistenceLogic {
    constructor(
        private readonly deps: {
            storage: Pick<BackendStorageModules, 'pageInteractions'>
        },
    ) {}

    saveContentEntity(
        ...args: Parameters<PageInteractionsStorage['saveContentEntity']>
    ): ReturnType<PageInteractionsStorage['saveContentEntity']> {
        return this.deps.storage.pageInteractions.saveContentEntity(...args)
    }

    patchContentEntityMetadata(
        ...args: Parameters<
            PageInteractionsStorage['patchContentEntityMetadata']
        >
    ): ReturnType<PageInteractionsStorage['patchContentEntityMetadata']> {
        return this.deps.storage.pageInteractions.patchContentEntityMetadata(
            ...args,
        )
    }
}
