import { Effect } from "effect";

/** Waits for the next frame of a window. A stop cancels the request. */
export const nextFrame = (ownerWindow: Window = window): Effect.Effect<void> =>
  Effect.callback((resume) => {
    const frame = ownerWindow.requestAnimationFrame(() => resume(Effect.void));
    return Effect.sync(() => ownerWindow.cancelAnimationFrame(frame));
  });
