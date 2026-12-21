import type { RpcTransport } from '@/features/web-extension-rpc/types'

export interface MobileSidebarPageBridgeTransport extends RpcTransport {
    rejectPendingCalls(error: Error): void
}

export interface MobileSidebarPageRuntime {
    transport: MobileSidebarPageBridgeTransport
    startTransport(getDocumentKey: () => string | null): void
    stopTransport(): void
    messaging: MobileSidebarMessagingServiceInterface
}

export interface MobileSidebarMessagingServiceInterface {
    postMessage(message: { type: string }): void
}
