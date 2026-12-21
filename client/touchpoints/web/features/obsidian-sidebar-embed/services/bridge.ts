import { type MemexSidebarHostMessage } from '@/features/obsidian/sidebar-iframe-bridge'
import {
    OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
    isMemexSidebarHostMessage,
} from '@/features/obsidian/sidebar-iframe-bridge'
export interface ObsidianSidebarBridgeServiceInterface {
    installOpenExternalUrlBridge(): () => void
    listenForHostMessages(
        listener: (message: MemexSidebarHostMessage) => void,
    ): () => void
    notifyReady(): void
    scheduleNextFrame(callback: () => void): void
}
export class ObsidianSidebarBridgeService implements ObsidianSidebarBridgeServiceInterface {
    constructor(private readonly browserWindow: Window) {}
    installOpenExternalUrlBridge(): () => void {
        const originalWindowOpen = this.browserWindow.open.bind(
            this.browserWindow,
        )
        this.browserWindow.open = ((
            url?: string | URL,
            target?: string,
            features?: string,
        ) => {
            if (url == null) {
                return originalWindowOpen(url, target, features)
            }
            const resolvedUrl = this.resolveExternalUrl(String(url))
            if (
                resolvedUrl == null ||
                this.browserWindow.parent === this.browserWindow
            ) {
                return originalWindowOpen(url, target, features)
            }
            this.browserWindow.parent.postMessage(
                {
                    type: 'memex:iframe:open-external-url',
                    bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
                    url: resolvedUrl,
                },
                '*',
            )
            return null
        }) as Window['open']
        return () => {
            this.browserWindow.open = originalWindowOpen
        }
    }
    listenForHostMessages(
        listener: (message: MemexSidebarHostMessage) => void,
    ): () => void {
        const handleMessage = (event: MessageEvent): void => {
            if (
                event.source !== this.browserWindow.parent ||
                !isMemexSidebarHostMessage(event.data)
            ) {
                return
            }
            listener(event.data)
        }
        this.browserWindow.addEventListener('message', handleMessage)
        return () =>
            this.browserWindow.removeEventListener('message', handleMessage)
    }
    notifyReady(): void {
        if (this.browserWindow.parent === this.browserWindow) {
            return
        }
        this.browserWindow.parent.postMessage(
            {
                type: 'memex:iframe:ready',
                bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
            },
            '*',
        )
    }
    scheduleNextFrame(callback: () => void): void {
        this.browserWindow.requestAnimationFrame(callback)
    }
    private resolveExternalUrl(url: string): string | null {
        try {
            const resolved = new URL(url, this.browserWindow.location.href)
            if (
                resolved.protocol !== 'https:' &&
                resolved.protocol !== 'http:'
            ) {
                return null
            }
            return resolved.toString()
        } catch {
            return null
        }
    }
}
