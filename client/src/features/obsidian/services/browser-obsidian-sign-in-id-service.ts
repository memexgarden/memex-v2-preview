import type { ObsidianSignInIdServiceInterface } from './types'

export class BrowserObsidianSignInIdService implements ObsidianSignInIdServiceInterface {
    generate(): string {
        return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
            byte.toString(16).padStart(2, '0'),
        ).join('')
    }
}
