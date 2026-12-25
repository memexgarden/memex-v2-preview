import type { Browser } from "@e2e-dev/web";
import type { Locator, Screen } from "e2e";

/** What floats over an open chat. AskChatPageObject has the chat itself. */
export class ChatPanelPageObject {
  readonly #screen: Screen;
  readonly #browser: Browser;

  constructor(screen: Screen, browser: Browser) {
    this.#screen = screen;
    this.#browser = browser;
  }

  /** The notice of a check of the AI accounts that did not work. */
  get failedConnectionCheck(): Locator {
    return this.#screen.getByText(/^Could not check your AI connection/);
  }

  /** Presses on the chat, beside the open list of chats that floats over it. */
  async pressBesideHistory(): Promise<void> {
    const field = await this.#screen
      .getByPlaceholder("Search chats")
      .boundingBox();
    if (!field) throw new Error("The chat history is not open.");
    // The field ends 16 px before the edge of the list.
    await this.#browser.mouse.move(
      field.x + field.width + 60,
      field.y + field.height / 2,
    );
    await this.#browser.mouse.down();
    await this.#browser.mouse.up();
  }
}
