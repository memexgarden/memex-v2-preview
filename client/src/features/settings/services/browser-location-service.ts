import type { BrowserLocationServiceInterface } from './types'

export class BrowserLocationService implements BrowserLocationServiceInterface {
    constructor(private readonly browserWindow: Pick<Window, 'location'>) {}

    getCurrentUrl(): string {
        return this.browserWindow.location.href
    }
}
