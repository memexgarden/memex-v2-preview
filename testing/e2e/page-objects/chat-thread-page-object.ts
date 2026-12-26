import type { Locator, Screen } from "e2e";

/** What is around the messages of an open chat, in the dashboard and beside a page. */
export class ChatThreadPageObject {
  readonly #screen: Screen;

  constructor(screen: Screen) {
    this.#screen = screen;
  }

  /** The notice that the check for a linked AI account failed. */
  get failedAiCheckNotice(): Locator {
    return this.#screen.getByText(/^Could not check your AI connection/);
  }

  get findInThreadButton(): Locator {
    return this.#screen.getByRole("button", {
      name: "Find in thread",
      exact: true,
    });
  }
}
