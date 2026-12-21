import type { ClipboardServiceInterface } from "./types.js";

export class BrowserClipboardService implements ClipboardServiceInterface {
  writeText(text: string): Promise<void> {
    return navigator.clipboard.writeText(text);
  }
}
