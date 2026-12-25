import { Effect } from "effect";

type Account = string | null;

/**
 * The account that an event belongs to is the one that was signed in when the
 * event arrived. The first turn of the worker cannot read it, but nothing can
 * change it before the start reads it.
 */
export function createWakeAccount() {
  let first: Account | undefined;
  let current: Account | undefined;
  return {
    /** Call this with the stored account, and then with each change. */
    update(account: Account): void {
      if (first === undefined) first = account;
      current = account;
    },
    /** A sign-in or a sign-out alone does not give the event to another account. */
    checkArrival(): () => boolean {
      const arrived = current;
      return () => {
        const account = arrived === undefined ? first : arrived;
        return !account || !current || account === current;
      };
    },
  };
}

export type WakeAccount = ReturnType<typeof createWakeAccount>;

/** Whether the frame still shows the page that it showed for the event. */
export function checkPage({
  webNavigation,
  tabId,
  frameId = 0,
  documentId,
  url,
}: {
  webNavigation: Pick<typeof chrome.webNavigation, "getFrame">;
  tabId: number;
  frameId?: number;
  documentId?: string;
  /** Leave it out when the page may change its URL. */
  url?: string;
}): Effect.Effect<boolean> {
  return Effect.tryPromise(() =>
    webNavigation.getFrame({ tabId, frameId }),
  ).pipe(
    Effect.map(
      (frame) =>
        frame != null &&
        (documentId === undefined || frame.documentId === documentId) &&
        (url === undefined || frame.url === url),
    ),
    // Chrome does not know a tab that closed.
    Effect.orElseSucceed(() => false),
  );
}
