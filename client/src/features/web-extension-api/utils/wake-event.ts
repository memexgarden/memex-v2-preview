import { Deferred, Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";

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
        // As in Chrome, the caller continues first, and a listener that throws
        // does not stop it.
        void runBoundaryEffect(
          Effect.andThen(
            Effect.yieldNow,
            Effect.sync(() => listener(...args)),
          ),
        );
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
  const ready = Deferred.makeUnsafe<MessageHandler>();
  onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== type) return false;
    void runBoundaryEffect(
      Deferred.await(ready).pipe(
        Effect.andThen((handle) =>
          Effect.sync(() => handle(message, sender, sendResponse)),
        ),
      ),
    );
    return true;
  });
  const handle = (handler: MessageHandler): void => {
    Deferred.doneUnsafe(ready, Effect.succeed(handler));
  };
  return {
    /** The handler must answer each message, also when it refuses it. */
    handle,
    /** Has no effect after a module handles the messages. */
    failStart: () =>
      handle((_message, _sender, sendResponse) =>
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
