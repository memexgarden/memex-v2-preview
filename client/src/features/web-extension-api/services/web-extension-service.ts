import { Effect } from "effect";
import {
  MEMEX_EXTENSION_COMMAND_READY_ELEMENT_ID,
  MEMEX_EXTENSION_COMMAND_READY_EVENT,
  MEMEX_EXTENSION_COMMAND_REQUEST_ELEMENT_PREFIX,
  MEMEX_EXTENSION_COMMAND_REQUEST_EVENT,
  MEMEX_EXTENSION_COMMAND_RESPONSE_ELEMENT_PREFIX,
  MEMEX_EXTENSION_COMMAND_RESPONSE_EVENT,
  memexExtensionCommandResponseSchema,
  type MemexExtensionCommand,
  type MemexExtensionCommandResponse,
} from "@app/common/features/web-extension-api/utils/command-bridge-protocol";
import type {
  RuntimeMessageListener,
  WebExtensionServiceInterface,
} from "../types";

/** How long a command waits for the content script to announce the bridge. */
const COMMAND_BRIDGE_READY_TIMEOUT_MS = 5_000;
/** The content script takes a request off the page as soon as it sees it. */
const COMMAND_BRIDGE_PICKUP_TIMEOUT_MS = 1_000;

type RuntimeSendMessage = (
  message: unknown,
  callback: (response: unknown) => void,
) => void;

export class WebExtensionService implements WebExtensionServiceInterface {
  constructor(
    private readonly deps: {
      runtime: typeof chrome.runtime | undefined;
      windowObject?: Window;
      /** Reads the runtime again, for a runtime that can change. Default: `runtime`. */
      getChromeRuntime?: () => typeof chrome.runtime | undefined;
    },
  ) {}

  private getChromeRuntime(): typeof chrome.runtime | undefined {
    return this.deps.getChromeRuntime
      ? this.deps.getChromeRuntime()
      : this.deps.runtime;
  }

  isRuntimeContextInvalidated(): boolean {
    const runtime = this.getChromeRuntime();
    if (!runtime?.getManifest) return false;

    try {
      runtime.getManifest();
      return false;
    } catch {
      return true;
    }
  }

  getManifestVersion(): string | undefined {
    return this.getChromeRuntime()?.getManifest?.().version;
  }

  isRuntimeMessagingAvailable(): boolean {
    return typeof this.deps.runtime?.sendMessage === "function";
  }

  hasRuntimeId(options?: { excludedIds?: string[] }): boolean {
    const runtimeId = this.deps.runtime?.id;
    return (
      typeof runtimeId === "string" &&
      runtimeId.length > 0 &&
      !options?.excludedIds?.includes(runtimeId)
    );
  }

  getRuntimeUrl(path: string): string {
    return this.deps.runtime?.getURL?.(path) ?? path;
  }

  async sendRuntimeMessage<Response = unknown>(params: {
    message: unknown;
  }): Promise<Response | undefined> {
    const runtime = this.deps.runtime;
    if (!runtime?.sendMessage) {
      throw new Error("Memex extension messaging is not available");
    }

    return new Promise<Response | undefined>((resolve, reject) => {
      const callback = (response: unknown) => {
        const lastError = runtime.lastError;
        if (lastError) {
          reject(new Error(lastError.message));
          return;
        }
        resolve(response as Response | undefined);
      };

      (runtime.sendMessage as unknown as RuntimeSendMessage)(
        params.message,
        callback,
      );
    });
  }

  addRuntimeMessageListener<Message, Response>(
    listener: RuntimeMessageListener<Message, Response>,
  ): () => void {
    const runtime = this.deps.runtime;
    if (!runtime?.onMessage) {
      throw new Error("Memex extension messaging is not available");
    }
    runtime.onMessage.addListener(listener);
    return () => runtime.onMessage.removeListener(listener);
  }

  isCommandBridgeReady(): boolean {
    return (
      this.deps.windowObject?.document.getElementById(
        MEMEX_EXTENSION_COMMAND_READY_ELEMENT_ID,
      ) != null
    );
  }

  sendCommandBridgeMessage(
    command: MemexExtensionCommand,
  ): Effect.Effect<MemexExtensionCommandResponse, Error> {
    return Effect.gen({ self: this }, function* () {
      const windowObject = this.deps.windowObject;
      if (!windowObject) {
        return yield* Effect.fail(
          new Error("The Memex extension is not available here"),
        );
      }
      if (!this.isCommandBridgeReady()) {
        yield* waitForCommandBridge(windowObject);
      }
      return yield* requestCommand(windowObject, command);
    });
  }
}

function requestCommand(
  windowObject: Window,
  command: MemexExtensionCommand,
): Effect.Effect<MemexExtensionCommandResponse, Error> {
  return Effect.callback((resume) => {
    const document = windowObject.document;
    const requestId = createCommandRequestId(windowObject);
    const responseElementId = `${MEMEX_EXTENSION_COMMAND_RESPONSE_ELEMENT_PREFIX}${requestId}`;
    const requestElement = document.createElement("meta");
    requestElement.id = `${MEMEX_EXTENSION_COMMAND_REQUEST_ELEMENT_PREFIX}${requestId}`;
    requestElement.textContent = JSON.stringify(command);

    const cleanup = () => {
      windowObject.clearTimeout(pickupTimeout);
      windowObject.removeEventListener(
        MEMEX_EXTENSION_COMMAND_RESPONSE_EVENT,
        handleResponse,
      );
      requestElement.remove();
    };
    const handleResponse = () => {
      const responseElement = document.getElementById(responseElementId);
      if (!responseElement) return;
      cleanup();
      const rawResponse = responseElement.textContent ?? "";
      responseElement.remove();
      resume(
        Effect.try({
          try: () =>
            memexExtensionCommandResponseSchema.parse(JSON.parse(rawResponse)),
          catch: () =>
            new Error("The Memex extension sent an invalid response"),
        }),
      );
    };
    // A request that stays on the page was not picked up, for
    // example after the extension was updated or reloaded.
    const pickupTimeout = windowObject.setTimeout(() => {
      if (!requestElement.isConnected) return;
      cleanup();
      resume(
        Effect.fail(
          new Error(
            "The Memex extension did not respond. Reload the page and try again.",
          ),
        ),
      );
    }, COMMAND_BRIDGE_PICKUP_TIMEOUT_MS);

    windowObject.addEventListener(
      MEMEX_EXTENSION_COMMAND_RESPONSE_EVENT,
      handleResponse,
    );
    document.documentElement.appendChild(requestElement);
    windowObject.dispatchEvent(
      new Event(MEMEX_EXTENSION_COMMAND_REQUEST_EVENT),
    );
    return Effect.sync(cleanup);
  });
}

function waitForCommandBridge(
  windowObject: Window,
): Effect.Effect<void, Error> {
  return Effect.callback((resume) => {
    const cleanup = () => {
      windowObject.clearTimeout(timeout);
      windowObject.removeEventListener(
        MEMEX_EXTENSION_COMMAND_READY_EVENT,
        handleReady,
      );
    };
    const handleReady = () => {
      cleanup();
      resume(Effect.void);
    };
    const timeout = windowObject.setTimeout(() => {
      cleanup();
      resume(
        Effect.fail(
          new Error(
            "The Memex extension is not installed or not connected to this Memex instance",
          ),
        ),
      );
    }, COMMAND_BRIDGE_READY_TIMEOUT_MS);
    windowObject.addEventListener(
      MEMEX_EXTENSION_COMMAND_READY_EVENT,
      handleReady,
    );
    return Effect.sync(cleanup);
  });
}

/** 32 hex characters; `getRandomValues` also works outside secure contexts. */
function createCommandRequestId(windowObject: Window): string {
  const bytes = windowObject.crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}
