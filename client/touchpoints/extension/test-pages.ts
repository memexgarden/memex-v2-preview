/** The open tabs of the fake browser, with their content scripts and RPC ports. */
import { installFakeChromeRuntime } from "@/features/web-extension-rpc/utils/test-fixtures/chrome-ports";
import type { RpcRequest } from "@/features/web-extension-rpc/types";
import { createBrowserEvent } from "@/features/onboarding/logic/test-onboarding-background-logic";

interface TestPage {
  url: string;
  documentId: string;
  /** Whether its content script answers. */
  hasScript?: boolean;
}

/** Call this before the fake browser, which replaces the global `chrome`. */
export function createTestPages({ callingTabId }: { callingTabId: number }) {
  const { runtime: ports } = installFakeChromeRuntime({ callingTabId });
  const open = new Map<number, TestPage>();
  const scriptCalls: Pick<RpcRequest, "moduleName" | "methodName" | "args">[] =
    [];
  const injectedTabs: number[] = [];

  const connect = (tabId: number, { name }: { name: string }) => {
    const onMessage = createBrowserEvent();
    const onDisconnect = createBrowserEvent();
    return {
      name,
      onMessage,
      onDisconnect,
      disconnect: () => undefined,
      postMessage: ({ id, moduleName, methodName, args }: RpcRequest) => {
        scriptCalls.push({ moduleName, methodName, args });
        const answer = open.get(tabId)?.hasScript
          ? { result: null }
          : { error: { message: "The page has no content script" } };
        queueMicrotask(() =>
          onMessage.emit({ type: "RPC_RESPONSE", id, ...answer }),
        );
      },
    };
  };

  return {
    open,
    scriptCalls,
    injectedTabs,
    /** The arguments of each call of one method of a content script. */
    callsOf: (method: string) =>
      scriptCalls
        .filter(({ methodName }) => methodName === method)
        .map(({ args }) => args),
    /** Opens the port of a call from a page or from an extension page. */
    connect: ports.connect,
    install: () => {
      Object.assign(chrome.runtime, { onConnect: ports.onConnect });
      Object.assign(chrome.webNavigation, {
        getFrame: async ({ tabId }: { tabId: number }) =>
          open.get(tabId) ?? null,
      });
      Object.assign(chrome.tabs, {
        connect,
        get: async (tabId: number) => ({ id: tabId, ...open.get(tabId) }),
      });
      Object.assign(chrome, {
        scripting: {
          executeScript: async ({ target }: { target: { tabId: number } }) => {
            injectedTabs.push(target.tabId);
            return [];
          },
        },
        windows: {
          getAll: async () => [
            { tabs: [...open].map(([id, { url }]) => ({ id, url })) },
          ],
          get: (
            _windowId: number,
            _options: unknown,
            onResult: (found: { type: string }) => void,
          ) => onResult({ type: "popup" }),
        },
      });
      Object.assign(chrome.permissions, { contains: async () => true });
    },
  };
}
