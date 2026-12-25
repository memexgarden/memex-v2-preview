import type { Locator, Screen } from "e2e";
import { BottomSheetPageObject } from "./bottom-sheet-page-object.ts";

const TITLE = "Connect your AI to ask questions";

/** The overlay that asks an account without an AI connection to add one. */
export class ConnectAiDialogPageObject {
  readonly #screen: Screen;

  constructor(screen: Screen) {
    this.#screen = screen;
  }

  get dialog(): Locator {
    return this.#screen.getByRole("dialog", { name: TITLE, exact: true });
  }

  /** On a phone the overlay is a sheet without a Close button. */
  async close(): Promise<void> {
    await this.dialog.waitFor({ state: "visible" });
    const closeButton = this.dialog.getByRole("button", {
      name: "Close",
      exact: true,
    });
    if ((await closeButton.count()) > 0) await closeButton.click();
    else await new BottomSheetPageObject(this.#screen).dragBarAway(TITLE);
    await this.dialog.waitFor({ state: "hidden" });
  }
}
