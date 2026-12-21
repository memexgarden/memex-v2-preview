import type { ClipboardServiceInterface } from "./types.js";

/** A clipboard that keeps each text that the app wrote. */
export class FakeClipboardService implements ClipboardServiceInterface {
  readonly texts: string[] = [];
  private refuseNext = false;

  /** The next write rejects, as a browser does without permission. */
  refuseNextWrite(): void {
    this.refuseNext = true;
  }

  async writeText(text: string): Promise<void> {
    if (this.refuseNext) {
      this.refuseNext = false;
      throw new Error("The browser refused the clipboard");
    }
    this.texts.push(text);
  }
}
