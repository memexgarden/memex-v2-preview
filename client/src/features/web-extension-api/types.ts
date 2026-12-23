import type {
  MemexExtensionCommand,
  MemexExtensionCommandResponse,
} from "@app/common/features/web-extension-api/utils/command-bridge-protocol";

export type RuntimeMessageListener<Message, Response> = (
  message: Message,
  sender: unknown,
  sendResponse: (response?: Response) => void,
) => boolean | Promise<Response> | undefined;

export interface WebExtensionServiceInterface {
  isRuntimeMessagingAvailable(): boolean;
  isRuntimeContextInvalidated(): boolean;
  getManifestVersion(): string | undefined;
  hasRuntimeId(options?: { excludedIds?: string[] }): boolean;
  getRuntimeUrl(path: string): string;
  sendRuntimeMessage<Response = unknown>(params: {
    message: unknown;
  }): Promise<Response | undefined>;
  addRuntimeMessageListener<Message, Response>(
    listener: RuntimeMessageListener<Message, Response>,
  ): () => void;
  /** True once the extension announced the command bridge on this page. */
  isCommandBridgeReady(): boolean;
  /**
   * Sends a command through the extension's content script. Rejects if
   * the bridge does not announce itself or pick up the request in time.
   * After pickup, the promise waits for the bridge response.
   */
  sendCommandBridgeMessage(
    command: MemexExtensionCommand,
  ): Promise<MemexExtensionCommandResponse>;
}

export interface PageElementServiceInterface {
  notifyWhenCustomElementDefined(args: {
    tabId: number;
    tagName: string;
    eventName: string;
  }): Promise<void>;
}

export interface WebExtensionNavigationServiceInterface {
  getRuntimeUrl(path: string): string;
  openTab(url: string): Promise<void>;
}
