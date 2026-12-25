import { Effect } from "effect";
import { serializeRpcError } from "@app/common/features/core/utils/serialize-error";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import {
  holdWakeEvent,
  type BrowserEvent,
} from "@/features/web-extension-api/utils/wake-event";
import type { WakeAccount } from "@/features/web-extension-api/utils/wake-event-checks";
import type {
  RpcEvent,
  RpcRequest,
  RpcRuntimeEvents,
} from "@/features/web-extension-rpc/types";
import { RPC_CALL_PORT_NAME } from "@/features/web-extension-rpc/utils/web-extension-rpc-call-attempt";

type Port = chrome.runtime.Port;
type EventArgs = [message: RpcEvent, sender: chrome.runtime.MessageSender];

interface HeldCall {
  port: Port;
  isOpen: () => boolean;
  isSameAccount: () => boolean;
}

/**
 * Chrome drops the request of a port that has no message listener, and the
 * caller does not send it again. So the port of a held call holds its request.
 * The request does not run when its caller left.
 */
function holdCall(port: Port, account: WakeAccount): HeldCall {
  let isOpen = true;
  port.onDisconnect.addListener(() => {
    isOpen = false;
  });
  const heldPort: Port = {
    name: port.name,
    sender: port.sender,
    onMessage: holdWakeEvent(port.onMessage, () =>
      Effect.sync(() => isOpen),
    ) as Port["onMessage"],
    onDisconnect: port.onDisconnect,
    postMessage: (message) => port.postMessage(message),
    disconnect: () => port.disconnect(),
  };
  return {
    port: heldPort,
    isOpen: () => isOpen,
    isSameAccount: account.checkArrival(),
  };
}

/** Answers the call of a port without running it. */
function refuseCall(port: Port, error: Error): void {
  port.onMessage.addListener(({ id }: RpcRequest) =>
    port.postMessage({ type: "RPC_RESPONSE", id, ...serializeRpcError(error) }),
  );
}

/** Call this in the first turn of the service worker. */
export function holdRpcWakeEvents({
  runtime,
  account,
  failedStart,
}: {
  runtime: Pick<typeof chrome.runtime, "onConnect" | "onMessage">;
  account: WakeAccount;
  /** The error of each call when the worker cannot start. */
  failedStart: string;
}) {
  let isServed = false;
  const connectListeners = new Map<
    (call: HeldCall) => void,
    (port: Port) => void
  >();
  const calls = holdWakeEvent<[HeldCall]>({
    addListener(listener) {
      const onConnect = (port: Port) => {
        if (!port.name.startsWith(RPC_CALL_PORT_NAME)) return;
        listener(holdCall(port, account));
      };
      connectListeners.set(listener, onConnect);
      runtime.onConnect.addListener(onConnect);
    },
    removeListener(listener) {
      const onConnect = connectListeners.get(listener);
      if (onConnect) runtime.onConnect.removeListener(onConnect);
      connectListeners.delete(listener);
    },
  });
  const events = holdWakeEvent<EventArgs>(
    runtime.onMessage as unknown as BrowserEvent<EventArgs>,
    (message) => {
      const isSameAccount = account.checkArrival();
      return Effect.sync(
        () => message?.type === "RPC_EVENT" && isSameAccount(),
      );
    },
  );

  // Each module of the worker listens to its own events. The held events go to
  // the first listener only, so all modules share it.
  const eventListeners = new Set<(...args: EventArgs) => void>();
  const shareEvent = (...args: EventArgs) =>
    eventListeners.forEach((listener) => listener(...args));
  const served = new Map<(port: Port) => void, (call: HeldCall) => void>();
  const runtimeEvents: RpcRuntimeEvents = {
    onConnect: {
      addListener(listener) {
        isServed = true;
        const serve = ({ port, isOpen, isSameAccount }: HeldCall) => {
          if (!isOpen()) return;
          if (isSameAccount()) listener(port);
          else refuseCall(port, new AccountChangedError());
        };
        served.set(listener, serve);
        calls.addListener(serve);
      },
      removeListener(listener) {
        const serve = served.get(listener);
        if (serve) calls.removeListener(serve);
        served.delete(listener);
      },
    },
    onMessage: {
      addListener(listener) {
        eventListeners.add(listener);
        if (eventListeners.size === 1) events.addListener(shareEvent);
      },
      removeListener(listener) {
        eventListeners.delete(listener);
        if (eventListeners.size === 0) events.removeListener(shareEvent);
      },
    },
  };
  return {
    runtimeEvents,
    /** Has no effect after the transport serves the calls. */
    failStart: (): void => {
      if (isServed) return;
      calls.addListener(({ port }) => refuseCall(port, new Error(failedStart)));
      events.addListener(() => undefined);
    },
  };
}
