interface BrowserEvent<Args extends unknown[]> {
  addListener(listener: (...args: Args) => void): void;
  removeListener(listener: (...args: Args) => void): void;
}

/**
 * Chrome gives the event that starts a stopped service worker only to the
 * listeners of the worker's first turn. Call this in that turn, for a module
 * that loads later: its first listener also gets the events it missed.
 */
export function holdWakeEvent<Args extends unknown[]>(
  event: BrowserEvent<Args>,
): BrowserEvent<Args> {
  const held: Args[] = [];
  const hold = (...args: Args) => void held.push(args);
  event.addListener(hold);
  return {
    addListener(listener) {
      event.addListener(listener);
      event.removeListener(hold);
      for (const args of held.splice(0)) {
        // As in Chrome, a listener that throws does not stop its caller.
        queueMicrotask(() => listener(...args));
      }
    },
    removeListener: (listener) => event.removeListener(listener),
  };
}

type MessageListener = Parameters<
  typeof chrome.runtime.onMessage.addListener
>[0];
type MessageHandler = (...args: Parameters<MessageListener>) => void;

/**
 * Listens for one type of message from the worker's first turn on. The sender
 * waits for its answer until a module that loads later handles the message, or
 * until the start of the worker fails.
 */
export function holdWakeMessage({
  onMessage,
  type,
  failedStartAnswer,
}: {
  onMessage: Pick<typeof chrome.runtime.onMessage, "addListener">;
  type: string;
  failedStartAnswer: unknown;
}) {
  const ready = Promise.withResolvers<MessageHandler>();
  onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== type) return false;
    void ready.promise.then((handle) => handle(message, sender, sendResponse));
    return true;
  });
  return {
    /** The handler must answer each message, also when it refuses it. */
    handle: (handler: MessageHandler) => ready.resolve(handler),
    /** Has no effect after a module handles the messages. */
    failStart: () =>
      ready.resolve((_message, _sender, sendResponse) =>
        sendResponse(failedStartAnswer),
      ),
  };
}

/** The events that must reach a module even when they start the worker. */
export function holdWakeEvents(
  browser: Pick<typeof chrome, "action" | "alarms" | "contextMenus">,
) {
  return {
    alarm: holdWakeEvent(browser.alarms.onAlarm),
    actionClicked: holdWakeEvent(browser.action.onClicked),
    contextMenuClicked: holdWakeEvent(browser.contextMenus.onClicked),
  };
}

export type WakeEvents = ReturnType<typeof holdWakeEvents>;
