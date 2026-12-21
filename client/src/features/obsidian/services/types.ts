export interface ObsidianExternalUrlServiceInterface {
    openWithAnchor(url: string): boolean
    openInHost(url: string): Promise<boolean>
}

export interface ObsidianSignInIdServiceInterface {
    generate(): string
}
