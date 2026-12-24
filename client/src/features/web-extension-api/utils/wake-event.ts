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
