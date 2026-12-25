import { Effect } from "effect";

/** Ends at the next frame, or at once when the signal aborts. */
export function waitForAnimationFrame(
  signal: AbortSignal,
): Effect.Effect<void> {
  return Effect.callback((resume) => {
    if (signal.aborted) {
      resume(Effect.void);
      return;
    }
    const finish = () => {
      signal.removeEventListener("abort", cancel);
      resume(Effect.void);
    };
    const cancel = () => {
      cancelAnimationFrame(frame);
      finish();
    };
    const frame = requestAnimationFrame(finish);
    signal.addEventListener("abort", cancel, { once: true });
    return Effect.sync(cancel);
  });
}
