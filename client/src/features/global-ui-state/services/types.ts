import type { Effect } from "effect";

export interface GlobalUIBrowserServiceInterface {
  getCurrentPageSourceUrlOverride(): string | null;
  waitForPageLoad(): Effect.Effect<void>;
  waitForYouTubeTitle(previousVideoTitle?: string): Effect.Effect<string>;
  hasWindow(): boolean;
  hasDocument(): boolean;
  getCurrentUrl(): string;
  openNewTab(url: string): void;
  getNativeMessageSender(): ((message: string) => void) | undefined;
  listenToWindowEvent(
    eventName: string,
    listener: (event: Event) => void,
  ): () => void;
  isDocumentHidden(): boolean;
  isDocumentVisibleOrFocused(): boolean;
  listenToContentChangesActivity(params: {
    onVisibilityChange: () => void;
    onUserActivity: () => void;
  }): () => void;
  listenToVisibilityAndFocus(listener: () => void): () => void;
  listenToKeydown(listener: (event: KeyboardEvent) => void): () => void;
  addBeforeUnloadListener(listener: (event: BeforeUnloadEvent) => void): void;
  removeBeforeUnloadListener(
    listener: (event: BeforeUnloadEvent) => void,
  ): void;
}
