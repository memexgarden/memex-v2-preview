import type {
    SubstackImportHttpServiceDeps,
    SubstackImportHttpServiceInterface,
} from './types'

export class SubstackImportHttpService implements SubstackImportHttpServiceInterface {
    constructor(private readonly deps: SubstackImportHttpServiceDeps) {}

    async fetchWithCredentials(
        input: RequestInfo | URL,
        init?: RequestInit,
    ): Promise<Response> {
        return this.deps.fetch(input, {
            ...init,
            credentials: 'include',
            headers: new Headers(init?.headers),
        })
    }
}
