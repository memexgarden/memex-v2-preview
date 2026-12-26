import { onTestFinished, vi } from "vitest";

/**
 * Puts the page in the phone app. The app is the outside service: the test
 * reads the messages that it gets and sends its answers.
 */
export function openInPhoneApp(
  resultEventType: string,
  { hasBridge = true }: { hasBridge?: boolean } = {},
) {
  const messages: Array<Record<string, unknown> & { requestId: string }> = [];
  if (hasBridge) {
    Object.assign(window, {
      ReactNativeWebView: {
        postMessage: (message: string) => messages.push(JSON.parse(message)),
      },
    });
  }
  const added = vi.spyOn(window, "addEventListener");
  const removed = vi.spyOn(window, "removeEventListener");
  onTestFinished(() => {
    Reflect.deleteProperty(window, "ReactNativeWebView");
    added.mockRestore();
    removed.mockRestore();
  });
  const callsFor = (spy: typeof added | typeof removed) =>
    spy.mock.calls.filter(([type]) => type === resultEventType);
  return {
    messages,
    /** The listeners that still wait for an answer of the app. */
    listenerCount: () => {
      const listeners = callsFor(added).map(([, listener]) => listener);
      for (const [, listener] of callsFor(removed)) {
        const index = listeners.indexOf(listener);
        if (index >= 0) listeners.splice(index, 1);
      }
      return listeners.length;
    },
  };
}

/** The event that the app dispatches in the page with its answer. */
export function answerFromPhoneApp(
  resultEventType: string,
  detail: Record<string, unknown> & { requestId: string },
): void {
  window.dispatchEvent(new window.CustomEvent(resultEventType, { detail }));
}
