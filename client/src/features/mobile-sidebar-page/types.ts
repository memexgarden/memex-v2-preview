import type { RpcTransport } from "@/features/web-extension-rpc/types";

/** `overlay` on a phone, `side` next to the page on tablets and desktops. */
export type MobileSidebarLayout = "overlay" | "side";

export interface MobileSidebarPageBridgeTransport extends RpcTransport {
  rejectPendingCalls(error: Error): void;
}

export interface MobileSidebarPageRuntime {
  transport: MobileSidebarPageBridgeTransport;
  startTransport(getDocumentKey: () => string | null): void;
  stopTransport(): void;
  messaging: MobileSidebarMessagingServiceInterface;
}

export interface MobileSidebarMessagingServiceInterface {
  postMessage(message: { type: string }): void;
}
