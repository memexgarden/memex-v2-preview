import type {
    MobileContentScriptFetchResponse,
    MobileContentScriptServiceDeps,
    MobileContentScriptServiceInterface,
} from './types'

export type {
    MobileContentScriptCacheServiceInterface,
    MobileContentScriptFetchResponse,
    MobileContentScriptServiceDeps,
    MobileContentScriptServiceInterface,
} from './types'

export class MobileContentScriptService implements MobileContentScriptServiceInterface {
    constructor(private readonly deps: MobileContentScriptServiceDeps) {}

    fetch(
        url: string,
        init?: { cache?: 'no-store' },
    ): Promise<MobileContentScriptFetchResponse> {
        return this.deps.fetch(url, init)
    }
}
