import type {
  MemexSidebarHostMessage,
  MemexSidebarIframeMessage,
} from "./utils/sidebar-iframe-bridge";
import type { buildObsidianResultCardTransferData } from "./utils/result-card-format";

export type BuildObsidianResultCardTransferData =
  typeof buildObsidianResultCardTransferData;
export type { MemexResultCardTransferData } from "./utils/result-card-format";
export type { ResultTemplateEditorProps } from "./ui/result-template-editor";

export interface ObsidianSidebarBridgeOptions {
  iframeOrigin: string;
  bridgeVersion: number;
  readyTimeoutMs?: number;
  onReady: () => void;
  onBridgeVersionMismatch: (message: MemexSidebarIframeMessage) => void;
  onReadyTimeout: () => void;
  onRequestAuth: () => void;
  onOpenExternalUrl: (url: string) => void;
  onNativeAction?: (
    message: Extract<
      MemexSidebarIframeMessage,
      { type: "memex:iframe:native-action" }
    >,
  ) => void;
  onTelemetry?: (
    message: Extract<
      MemexSidebarIframeMessage,
      { type: "memex:iframe:telemetry" }
    >,
  ) => void;
}

export interface ObsidianSidebarBridgeConnection {
  attach(iframe: HTMLIFrameElement): void;
  detach(): void;
  /** Returns whether the load started a document that is not ready yet. */
  handleIframeLoad(): boolean;
  ready(): boolean;
  postMessage(message: MemexSidebarHostMessage): void;
}

export interface ObsidianSidebarBridgeServiceInterface {
  createConnection(
    options: ObsidianSidebarBridgeOptions,
  ): ObsidianSidebarBridgeConnection;
}
