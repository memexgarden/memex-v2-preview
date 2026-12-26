import { Deferred, Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";

export const FAILED_START =
  "The Memex extension could not start. Reload it and try again.";

export interface BrowserEvent<Args extends unknown[]> {
  addListener(listener: (...args: Args) => void): void;
  removeListener(listener: (...args: Args) => void): void;
}

/**
 * Runs when an event arrives before its listener. The result tells later, when
 * the listener exists, whether the event may still act.
 */
export type ArrivalCheck<Args extends unknown[]> = (
  ...args: Args
) => Effect.Effect<boolean>;

/**
 * Chrome gives the event that starts a stopped service worker only to the
 * listeners of the worker's first turn. Call this in that turn, for a module
 * that loads later: its first listener also gets the events it missed.
 */
export function holdWakeEvent<Args extends unknown[]>(
  event: BrowserEvent<Args>,
  checkArrival: ArrivalCheck<Args> = () => Effect.succeed(true),
): BrowserEvent<Args> {
  const held: { args: Args; canAct: Effect.Effect<boolean> }[] = [];
  const hold = (...args: Args) =>
    void held.push({ args, canAct: checkArrival(...args) });
  event.addListener(hold);
  return {
    addListener(listener) {
      event.addListener(listener);
      event.removeListener(hold);
      for (const { args, canAct } of held.splice(0)) {
        // As in Chrome, the caller continues first, and a listener that throws
        // does not stop it.
        void runBoundaryEffect(
          Effect.gen(function* () {
            yield* Effect.yieldNow;
            if (yield* canAct) listener(...args);
          }),
        );
      }
    },
    removeListener: (listener) => event.removeListener(listener),
  };
}

type MessageListener = Parameters<
  typeof chrome.runtime.onMessage.addListener
>[0];
type MessageArgs = Parameters<MessageListener>;
type MessageHandler = (...args: MessageArgs) => void;

/**
 * Listens for one type of message from the worker's first turn on. The sender
 * waits for its answer until a module that loads later handles the message, or
 * until the start of the worker fails.
 */
export function holdWakeMessage({
  onMessage,
  type,
  failedStartAnswer,
  checkArrival,
  staleAnswer = failedStartAnswer,
}: {
  onMessage: Pick<typeof chrome.runtime.onMessage, "addListener">;
  type: string;
  failedStartAnswer: unknown;
  checkArrival?: ArrivalCheck<MessageArgs>;
  /** For a message that may not act any more when its handler exists. */
  staleAnswer?: unknown;
}) {
  const ready = Deferred.makeUnsafe<void>();
  const answerFailedStart: MessageHandler = (_message, _sender, sendResponse) =>
    sendResponse(failedStartAnswer);
  let current: MessageHandler | undefined;

  onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== type) return false;
    const canAct =
      current || !checkArrival
        ? Effect.succeed(true)
        : checkArrival(message, sender, sendResponse);
    void runBoundaryEffect(
      Effect.gen(function* () {
        yield* Deferred.await(ready);
        const isCurrent = current === answerFailedStart || (yield* canAct);
        if (isCurrent) current?.(message, sender, sendResponse);
        else sendResponse(staleAnswer);
      }),
    );
    return true;
  });

  const handle = (handler: MessageHandler): (() => void) => {
    current = handler;
    Deferred.doneUnsafe(ready, Effect.void);
    return () => {
      if (current === handler) current = answerFailedStart;
    };
  };
  return {
    /** The handler must answer each message, also when it refuses it. */
    handle,
    /** Has no effect while a module handles the messages. */
    failStart: (): void => {
      if (!current) handle(answerFailedStart);
    },
  };
}

export type WakeMessage = ReturnType<typeof holdWakeMessage>;

/** A message listener with the only types that it answers. */
export interface TypedMessageListener<Type extends string, Listener> {
  types: readonly Type[];
  listener: Listener;
}

/** Only the extension's service worker holds messages. */
export function listenForMessages({
  runtime,
  held,
  types,
  listener,
}: TypedMessageListener<string, MessageListener> & {
  runtime: Pick<typeof chrome.runtime, "onMessage">;
  held: ReadonlyMap<string, WakeMessage> | undefined;
}): () => void {
  if (!held) {
    runtime.onMessage?.addListener(listener);
    return () => runtime.onMessage?.removeListener(listener);
  }
  const stops = types.map((type) => held.get(type)?.handle(listener));
  return () => stops.forEach((stop) => stop?.());
}
