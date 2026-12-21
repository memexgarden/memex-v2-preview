export interface BrowserNavigationServiceInterface {
    getCurrentUrl(): string
    openInNewTab(url: string): void
}
