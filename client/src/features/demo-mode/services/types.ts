export interface DemoPageServiceInterface {
    readonly url: string
    readonly title: string
}

export interface DemoShadowUpdate {
    state: string
    revision: number
    senderId: string
}

export interface DemoShadowSyncServiceInterface {
    notifyUpdate(update: DemoShadowUpdate): void
    listen(listener: (update: DemoShadowUpdate) => void): () => void
    dispose(): void
}
