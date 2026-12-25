import type { Locator, Screen } from "e2e";

/** The dialog that opens after a person adds a Kindle "My Clippings.txt". */
export class KindleClippingsImportPageObject {
  readonly #screen: Screen;

  constructor(screen: Screen) {
    this.#screen = screen;
  }

  get title(): Locator {
    return this.#screen.getByText("Import Kindle clippings", { exact: true });
  }

  get books(): Locator {
    return this.#screen.getByLabel("Parsed Kindle books", { exact: true });
  }

  book(title: string): Locator {
    return this.books.getByRole("article", { name: title, exact: true });
  }

  cover(title: string): Locator {
    return this.books.getByRole("img", { name: `${title} cover`, exact: true });
  }

  get clippings(): Locator {
    return this.#screen.getByLabel("Selected book clippings", { exact: true });
  }

  clipping(text: string): Locator {
    return this.clippings.getByText(text, { exact: true });
  }
}
