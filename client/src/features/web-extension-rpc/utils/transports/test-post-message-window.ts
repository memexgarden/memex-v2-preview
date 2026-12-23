type MessageListener = (event: MessageEvent) => void;

export class FakeWindow {
  readonly listeners = new Set<MessageListener>();
  readonly posted: Array<{ data: unknown; targetOrigin: string }> = [];
  peer: FakeWindow | null = null;
  origin: string;
  throwOnPost = false;

  constructor(origin: string) {
    this.origin = origin;
  }

  get window(): Window {
    return this as this & Window;
  }

  addEventListener(type: string, listener: MessageListener): void {
    if (type === "message") {
      this.listeners.add(listener);
    }
  }

  removeEventListener(type: string, listener: MessageListener): void {
    if (type === "message") {
      this.listeners.delete(listener);
    }
  }

  postMessage(data: unknown, targetOrigin = "*"): void {
    if (this.throwOnPost) {
      throw new Error("Target window closed");
    }
    const cloned: unknown = structuredClone(data);
    this.posted.push({ data: cloned, targetOrigin });
    const source = this.peer;
    queueMicrotask(() => {
      if (this.throwOnPost) return;
      this.dispatch(cloned, source, source?.origin ?? this.origin);
    });
  }

  dispatch(
    data: unknown,
    source: FakeWindow | null,
    origin = source?.origin ?? this.origin,
  ): void {
    const event = {
      data,
      source: source?.window ?? null,
      origin,
    } as MessageEvent;
    for (const listener of Array.from(this.listeners)) {
      listener(event);
    }
  }
}

export function createWindowPair(
  clientOrigin = "https://app.example",
  serverOrigin = "https://frame.example",
) {
  const clientWindow = new FakeWindow(clientOrigin);
  const serverWindow = new FakeWindow(serverOrigin);
  clientWindow.peer = serverWindow;
  serverWindow.peer = clientWindow;
  return { clientWindow, serverWindow };
}
