import type { MemexSidebarHostMessage } from "../utils/sidebar-iframe-bridge";

export interface ObsidianExternalUrlServiceInterface {
  openWithAnchor(url: string): boolean;
  openInHost(url: string): Promise<boolean>;
}

export interface ObsidianSignInIdServiceInterface {
  generate(): string;
}

export interface ObsidianSidebarEmbedBridgeServiceInterface {
  installOpenExternalUrlBridge(): () => void;
  listenForHostMessages(
    listener: (message: MemexSidebarHostMessage) => void,
  ): () => void;
  notifyReady(): void;
  scheduleNextFrame(callback: () => void): void;
}
