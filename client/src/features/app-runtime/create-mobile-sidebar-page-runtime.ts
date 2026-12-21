import { MobileNativeRpcTransport } from '@/features/mobile-browser/mobile-native-rpc-transport'
import { NativeWebViewMessagingService } from '@/features/mobile-sidebar-page/services/native-web-view-messaging-service'
import type { MobileSidebarPageRuntime } from '@/features/mobile-sidebar-page/types'

export function createMobileSidebarPageRuntime(
    viewWindow: Window,
): MobileSidebarPageRuntime {
    let readDocumentKey: (() => string | null) | undefined
    const transport = new MobileNativeRpcTransport(viewWindow, {
        autoStart: false,
        documentBinding: { getDocumentKey: () => readDocumentKey?.() ?? null },
    })
    return {
        transport,
        startTransport(getDocumentKey) {
            readDocumentKey = getDocumentKey
            transport.start()
        },
        stopTransport() {
            transport.destroy()
            readDocumentKey = undefined
        },
        messaging: new NativeWebViewMessagingService(viewWindow),
    }
}
