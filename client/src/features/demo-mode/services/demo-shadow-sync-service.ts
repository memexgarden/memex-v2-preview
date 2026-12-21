import type { DemoShadowSyncServiceInterface, DemoShadowUpdate } from './types'

export class DemoShadowSyncService implements DemoShadowSyncServiceInterface {
    private channel: BroadcastChannel | null = null

    constructor(sessionId: string) {
        if (typeof BroadcastChannel !== 'undefined') {
            this.channel = new BroadcastChannel(
                `memex-demo-shadow:${sessionId}`,
            )
        }
    }

    notifyUpdate(update: DemoShadowUpdate): void {
        this.channel?.postMessage({ type: 'shadow-state-updated', ...update })
    }

    listen(listener: (update: DemoShadowUpdate) => void): () => void {
        const channel = this.channel
        if (!channel) {
            return () => {}
        }

        const handleMessage = (
            event: MessageEvent<Partial<DemoShadowUpdate> & { type?: string }>,
        ) => {
            const update = event.data
            if (
                update?.type === 'shadow-state-updated' &&
                typeof update.state === 'string' &&
                typeof update.revision === 'number' &&
                Number.isSafeInteger(update.revision) &&
                typeof update.senderId === 'string'
            ) {
                listener({
                    state: update.state,
                    revision: update.revision,
                    senderId: update.senderId,
                })
            }
        }
        channel.addEventListener('message', handleMessage)
        return () => channel.removeEventListener('message', handleMessage)
    }

    dispose(): void {
        this.channel?.close()
        this.channel = null
    }
}
