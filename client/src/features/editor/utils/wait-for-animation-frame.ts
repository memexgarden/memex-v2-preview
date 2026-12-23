/** Resolves at the next frame, or at once when the signal aborts. */
export function waitForAnimationFrame(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      signal.removeEventListener("abort", cancel);
      resolve();
    };
    const cancel = () => {
      cancelAnimationFrame(frame);
      finish();
    };
    const frame = requestAnimationFrame(finish);
    signal.addEventListener("abort", cancel, { once: true });
  });
}
