import { Effect } from "effect";

/** Waits until the document can be read. The caller's interruption ends it. */
export function waitForPageLoad(): Effect.Effect<void> {
  return Effect.callback((resume) => {
    if (
      document.readyState === "complete" ||
      document.readyState === "interactive"
    ) {
      resume(Effect.void);
      return;
    }

    const stop = () => {
      document.removeEventListener("DOMContentLoaded", onReady);
      window.removeEventListener("load", onReady);
    };

    const onReady = () => {
      if (
        document.readyState === "complete" ||
        document.readyState === "interactive"
      ) {
        stop();
        resume(Effect.void);
      }
    };

    document.addEventListener("DOMContentLoaded", onReady);
    window.addEventListener("load", onReady);
    return Effect.sync(stop);
  });
}

/**
 * Waits up to 10 seconds for the title of the new video. The caller's
 * interruption releases the listener, the observer and the timers.
 */
export function waitForYouTubeTitle(
  previousVideoTitle?: string,
): Effect.Effect<string> {
  let newTitle = previousVideoTitle;
  let originalTitle = previousVideoTitle;
  newTitle = previousVideoTitle?.replace(" - YouTube", "");
  if (previousVideoTitle === "YouTube") {
    previousVideoTitle = "";
  }

  const extractFromEvent = (event: Event): string | undefined => {
    return (
      event as CustomEvent<{
        response?: {
          playerResponse?: { videoDetails?: { title?: string } };
        };
      }>
    ).detail?.response?.playerResponse?.videoDetails?.title?.replace(
      " - YouTube",
      "",
    );
  };

  const extractFromDom = (): string | undefined => {
    const candidates = [
      "#title h1",
      "h1.title",
      "h1.ytd-watch-metadata",
      "h1.ytd-watch-metadata yt-formatted-string",
      "yt-formatted-string.ytd-watch-metadata",
    ];

    for (const selector of candidates) {
      const element = document.querySelector(selector);
      const text = element?.textContent?.trim();
      if (text?.length) {
        return text;
      }
    }

    return undefined;
  };

  const isNewTitle = (title: string | undefined): title is string => {
    if (!title?.trim()?.length) {
      return false;
    }

    const title1 = title.replace(" - YouTube", "");
    const title2 = (previousVideoTitle || "").replace(" - YouTube", "");
    const isNewTitle =
      (title1 !== title2 &&
        title2 !== originalTitle?.replace(" - YouTube", "")) ||
      (document.title !== "YouTube" && title1 !== title2);
    return isNewTitle;
  };

  return Effect.callback<string>((resume) => {
    let resolved = false;
    let lastPolledTitle = document.title;
    let observer: MutationObserver | undefined;
    let pollIntervalId: number | undefined;
    let timeoutId: number | undefined;

    const cleanup = () => {
      document.removeEventListener("yt-navigate-finish", onNavigateFinish);
      observer?.disconnect();
      if (pollIntervalId != null) {
        window.clearInterval(pollIntervalId);
      }
      if (timeoutId != null) {
        window.clearTimeout(timeoutId);
      }
    };

    const resolveOnce = (title: string) => {
      if (resolved) {
        return;
      }
      resolved = true;
      cleanup();
      const cleanedTitle = title.replace(" - YouTube", "");
      if (cleanedTitle === "YouTube") {
        resume(Effect.succeed(previousVideoTitle || "YouTube"));
      } else {
        resume(Effect.succeed(title));
      }
    };

    const tryResolve = (candidate: string | undefined) => {
      if (isNewTitle(candidate)) {
        resolveOnce(candidate);
      }
    };

    const onNavigateFinish = (event: Event) => {
      tryResolve(extractFromEvent(event));
      tryResolve(extractFromDom());
      tryResolve(document.title.replace(" - YouTube", ""));
    };

    document.addEventListener("yt-navigate-finish", onNavigateFinish);

    const titleElement =
      (document.querySelector("#title h1") ??
        document.querySelector("h1.ytd-watch-metadata") ??
        document.querySelector("h1.title")) ||
      undefined;

    if (titleElement) {
      observer = new MutationObserver(() => {
        tryResolve(extractFromDom());
      });
      observer.observe(titleElement, {
        subtree: true,
        childList: true,
        characterData: true,
      });
    }

    pollIntervalId = window.setInterval(() => {
      lastPolledTitle = document.title;
      tryResolve(lastPolledTitle);
    }, 100);

    timeoutId = window.setTimeout(() => {
      resolveOnce(lastPolledTitle || document.title);
    }, 10_000);

    tryResolve(extractFromDom());
    tryResolve(document.title);
    return Effect.sync(cleanup);
  });
}
