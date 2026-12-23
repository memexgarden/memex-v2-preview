import type { Effect } from "effect";
export interface PointerTrackingServiceInterface {
  start(): void;
  /** Reads the active trigger center as a share of the viewport height without starting tracking. */
  getLastPointerDownViewportY(): number | null;
}

export interface BrowserFileServiceInterface {
  readBlobAsText(
    blob: Blob,
    signal?: AbortSignal,
  ): Effect.Effect<string, unknown>;
  readBlobAsDataUrl(
    blob: Blob,
    signal?: AbortSignal,
  ): Effect.Effect<string, unknown>;
  createObjectUrl(blob: Blob): string;
  revokeObjectUrl(objectUrl: string): void;
  triggerDownload(params: {
    objectUrl: string;
    filename: string;
    hidden?: boolean;
    detached?: boolean;
  }): void;
}

type ClipboardSelectionFallback =
  "none" | "before-api" | "after-api-unavailable";

export interface ClipboardTextCopyOptions {
  allowPermissionPrompt?: boolean;
  selectionFallback?: ClipboardSelectionFallback;
}

export interface ClipboardRichContent {
  html: string;
  plainText: string;
}

export interface ClipboardServiceInterface {
  isTextWriteAvailable(): boolean;
  copyText(text: string, options?: ClipboardTextCopyOptions): Promise<void>;
  copyRichContent(
    content: ClipboardRichContent,
    options?: { fallbackText?: string },
  ): Promise<void>;
}
