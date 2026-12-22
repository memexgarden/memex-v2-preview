import { vi } from "vitest";

type Listener<TArgs extends unknown[]> = (...args: TArgs) => void;

/** Like a Chrome event: a second add of one handler is ignored, and only the exact handler is removed. */
export class FakeChromeEvent<TArgs extends unknown[]> {
  private readonly listeners = new Set<Listener<TArgs>>();

  get listenerCount(): number {
    return this.listeners.size;
  }

  addListener = (listener: Listener<TArgs>): void => {
    this.listeners.add(listener);
  };

  removeListener = (listener: Listener<TArgs>): void => {
    this.listeners.delete(listener);
  };

  emit = (...args: TArgs): void => {
    for (const listener of Array.from(this.listeners)) {
      listener(...args);
    }
  };
}

export interface FakePort {
  name: string;
  sender: { tab: { id: number } } | undefined;
  onMessage: FakeChromeEvent<[unknown, FakePort]>;
  onDisconnect: FakeChromeEvent<[FakePort]>;
  postMessage(message: unknown): void;
  disconnect(): void;
}

export interface FakeConnection {
  /** The tab that the caller connected to, or undefined for the runtime. */
  targetTabId: number | undefined;
  client: FakePort;
  server: FakePort;
  /** What the caller posted, after the structured clone. */
  requests: unknown[];
  /** Sends a message to the caller. */
  sendFromServer(message: unknown): void;
  isClosed(): boolean;
  /** Closes the channel from the other side, with `runtime.lastError` set as Chrome does. */
  closeFromServer(lastErrorMessage?: string): void;
}

/**
 * A Chrome runtime whose ports deliver messages in a later microtask, close in
 * pairs, and tell only the other end about `disconnect()`.
 */
export function installFakeChromeRuntime(params?: {
  /** The tab that each connection comes from. */
  callingTabId?: number;
  /** Runs before the port exists; throw to make `connect` fail. */
  onBeforeConnect?: (attempt: number) => void;
  /** Runs in the caller's `postMessage`; throw to make it fail. */
  onBeforeClientPost?: (attempt: number) => void;
}) {
  const connections: FakeConnection[] = [];
  const onConnect = new FakeChromeEvent<[FakePort]>();
  let attempts = 0;

  const runtime: {
    lastError: { message: string } | undefined;
    onConnect: typeof onConnect;
    onMessage: FakeChromeEvent<[unknown, unknown, unknown]>;
    connect: (extensionId: undefined, info: { name: string }) => FakePort;
  } = {
    lastError: undefined,
    onConnect,
    onMessage: new FakeChromeEvent(),
    connect: (_extensionId, { name }) => open(undefined, name),
  };

  const open = (targetTabId: number | undefined, name: string): FakePort => {
    const attempt = attempts;
    attempts += 1;
    params?.onBeforeConnect?.(attempt);

    let closed = false;
    const requests: unknown[] = [];
    const createEnd = (
      peer: () => FakePort,
      onPost: (message: unknown) => void,
    ): FakePort => ({
      name,
      sender:
        params?.callingTabId === undefined
          ? undefined
          : { tab: { id: params.callingTabId } },
      onMessage: new FakeChromeEvent(),
      onDisconnect: new FakeChromeEvent(),
      postMessage(message) {
        if (closed) {
          throw new Error("Attempting to use a disconnected port object");
        }
        onPost(message);
        const cloned: unknown = structuredClone(message);
        queueMicrotask(() => {
          if (!closed) {
            peer().onMessage.emit(cloned, peer());
          }
        });
      },
      disconnect() {
        if (closed) return;
        closed = true;
        peer().onDisconnect.emit(peer());
      },
    });

    const client: FakePort = createEnd(
      () => server,
      (message) => {
        params?.onBeforeClientPost?.(attempt);
        requests.push(structuredClone(message));
      },
    );
    const server: FakePort = createEnd(
      () => client,
      () => undefined,
    );
    connections.push({
      targetTabId,
      client,
      server,
      requests,
      sendFromServer: server.postMessage,
      isClosed: () => closed,
      closeFromServer: (lastErrorMessage) => {
        if (closed) return;
        closed = true;
        runtime.lastError =
          lastErrorMessage === undefined
            ? undefined
            : { message: lastErrorMessage };
        client.onDisconnect.emit(client);
        runtime.lastError = undefined;
      },
    });
    onConnect.emit(server);
    return client;
  };

  vi.stubGlobal("chrome", {
    runtime,
    tabs: {
      connect: (tabId: number, { name }: { name: string }) => open(tabId, name),
    },
  });

  return { runtime, connections };
}
