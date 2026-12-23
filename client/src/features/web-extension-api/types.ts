import type { Effect } from "effect";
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
   * Sends a command through the extension's content script. Fails if
   * the bridge does not announce itself or pick up the request in time.
   * After pickup, it waits for the bridge response.
   * Interruption takes back a request that was not picked up. After pickup
   * it ends only the wait: the extension still runs the command.
   */
  sendCommandBridgeMessage(
    command: MemexExtensionCommand,
  ): Effect.Effect<MemexExtensionCommandResponse, Error>;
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
