import type { BrowserNavigationServiceInterface } from './types'

export class BrowserNavigationService implements BrowserNavigationServiceInterface {
    getCurrentUrl(): string {
        return window.location.href
    }

    openInNewTab(url: string): void {
        window.open(url, '_blank')
    }
}
