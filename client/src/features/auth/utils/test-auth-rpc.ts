import { createRpcServer } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { createWebExtensionRpcServerListener } from "@/features/web-extension-rpc/utils/transports/web-extension-server";
import type { AuthBackgroundLogic } from "../logic/auth-background-logic";
import type { AuthBackgroundRemoteInterface } from "../logic/types";

type RemoteMethod = Exclude<keyof AuthBackgroundRemoteInterface, "events">;

/**
 * Calls the remote methods as a page in the given tab does: through the RPC
 * server and the extension's port listener, which add the calling tab.
 */
export function requestFromTab(auth: AuthBackgroundLogic, tabId: number) {
  const transport = new DirectRpcTransport();
  createRpcServer(transport, { auth });
  const listener = createWebExtensionRpcServerListener({
    portNamePrefix: "rpc",
    registry: transport.registry,
    trace: () => undefined,
  });
  return (methodName: RemoteMethod, args: unknown[] = []) =>
    new Promise<{ result?: unknown; error?: unknown }>((resolve) => {
      let send: ((message: unknown) => void) | undefined;
      listener({
        name: "rpc1",
        sender: { tab: { id: tabId } },
        onMessage: {
          addListener: (handler: (message: unknown) => void) => {
            send = handler;
          },
        },
        onDisconnect: {
          addListener: () => undefined,
          removeListener: () => undefined,
        },
        postMessage: resolve,
      } as unknown as chrome.runtime.Port);
      send?.({
        type: "RPC_REQUEST",
        id: "1",
        moduleName: "auth",
        methodName,
        args,
      });
    });
}
