import type { BackendStorageModules } from '~/storage/types'

type CredentialStorage = BackendStorageModules['twitterCredentials']

/** Apart from TwitterLogic, so that billing does not need its services. */
export class XCredentialStatusLogic {
    constructor(
        private readonly deps: {
            storage: Pick<BackendStorageModules, 'twitterCredentials'>
        },
    ) {}

    getCredentialStatus(
        ...args: Parameters<CredentialStorage['getCredentialStatus']>
    ): ReturnType<CredentialStorage['getCredentialStatus']> {
        return this.deps.storage.twitterCredentials.getCredentialStatus(...args)
    }
}
