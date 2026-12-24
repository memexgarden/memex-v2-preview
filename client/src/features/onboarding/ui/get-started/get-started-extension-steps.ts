import { Effect } from "effect";
import { SETUP_SAVE_ERROR } from "./get-started-helpers";
import type { GetStartedView } from "./get-started-view";

/**
 * Opens the store page after the answers are stored. The window must open
 * before the save, because a browser blocks a later one. The answers are
 * stored also when the page closes, but then the window closes too.
 */
export function installExtensionEffect({
  signal,
  saveAnswers,
  getDownloadUrl,
  showError,
}: {
  signal: AbortSignal;
  saveAnswers: Effect.Effect<void, unknown>;
  getDownloadUrl(): string;
  showError(message: string): void;
}): Effect.Effect<void, unknown> {
  return Effect.suspend(() => {
    const installWindow = window.open("about:blank", "_blank");
    if (installWindow == null) {
      showError("Allow pop-ups for Memex, then try installing again.");
      return Effect.void;
    }
    installWindow.opener = null;
    const closeInstallWindow = () => installWindow.close();
    signal.addEventListener("abort", closeInstallWindow, { once: true });

    return saveAnswers.pipe(
      Effect.andThen(
        Effect.try({
          try: () => {
            if (signal.aborted) return;
            installWindow.location.replace(getDownloadUrl());
          },
          catch: (error) => error,
        }),
      ),
      Effect.tapError((error) =>
        Effect.sync(() => {
          closeInstallWindow();
          if (!signal.aborted) showError(SETUP_SAVE_ERROR);
          console.error(
            "Failed to save onboarding before extension install",
            error,
          );
        }),
      ),
      Effect.ensuring(
        Effect.sync(() =>
          signal.removeEventListener("abort", closeInstallWindow),
        ),
      ),
    );
  }).pipe(Effect.uninterruptible);
}

export function needsExtensionTutorial(view: GetStartedView): boolean {
  const path = view.onboardingPath;
  return (
    path?.status === "in_progress" &&
    path.progress.onboarding_complete == null &&
    view.extensionInstalled &&
    !view.isMobile &&
    view.isExtensionOnboarding
  );
}
