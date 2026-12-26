import { Effect } from "effect";

const POLL_INTERVAL_MS = 50;
const TIMEOUT_MS = 30_000;

/**
 * Runs a subscription login's authorize redirects in a hidden frame and
 * returns the `#<provider>_login=…` hash that the provider runtime sends back
 * to this origin. The outer page stays in place. The frame goes with the end of
 * the Effect.
 */
export function captureLoginHashInFrame(params: {
  url: string;
  hashKey: string;
  signal: AbortSignal;
}): Effect.Effect<string, Error> {
  return Effect.callback<string, Error>((resume) => {
    const cancelled = () => Effect.fail(new Error("Sign-in was cancelled"));
    if (params.signal.aborted) return resume(cancelled());
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.style.display = "none";
    const onAbort = () => finish(cancelled());
    const cleanup = () => {
      clearInterval(pollTimer);
      clearTimeout(timeoutTimer);
      params.signal.removeEventListener("abort", onAbort);
      frame.remove();
    };
    const finish = (result: Effect.Effect<string, Error>) => {
      cleanup();
      resume(result);
    };
    /** The hash once the frame is back on this origin, or the error it landed with. */
    const readFrame = (): { hash: string } | { error: string } | null => {
      let location: Location | undefined;
      try {
        // Reading the hash throws while the frame is on another origin.
        location = frame.contentWindow?.location;
        if (!location || location.href === "about:blank") return null;
        if (new URLSearchParams(location.hash.slice(1)).has(params.hashKey)) {
          return { hash: location.hash };
        }
      } catch {
        return null;
      }
      const search = new URLSearchParams(location.search);
      const hash = new URLSearchParams(location.hash.slice(1));
      const error =
        search.get("error_description") ||
        search.get("error") ||
        hash.get("error_description") ||
        hash.get("error");
      return error ? { error } : null;
    };
    params.signal.addEventListener("abort", onAbort);
    const pollTimer = setInterval(() => {
      const result = readFrame();
      if (!result) return;
      finish(
        "hash" in result
          ? Effect.succeed(result.hash)
          : Effect.fail(new Error(result.error)),
      );
    }, POLL_INTERVAL_MS);
    const timeoutTimer = setTimeout(
      () =>
        finish(
          Effect.fail(
            new Error("Sign-in took too long to start. Please try again."),
          ),
        ),
      TIMEOUT_MS,
    );
    frame.src = params.url;
    document.body.appendChild(frame);
    return Effect.sync(cleanup);
  });
}
