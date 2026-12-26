import type { WebApp } from "@e2e-dev/web";
import type { Locator, Screen } from "e2e";

/** The "Add a display name to share" dialog that sharing opens first. */
export class ShareDisplayNameGatePageObject {
  readonly #screen: Pick<Screen, "getByRole">;

  /** `screen` is the whole page, or the in-page UI of the extension. */
  constructor(_app: WebApp, screen: Pick<Screen, "getByRole">) {
    this.#screen = screen;
  }

  get dialog(): Locator {
    return this.#screen.getByRole("dialog", {
      name: "Add a display name to share",
      exact: true,
    });
  }

  get displayNameField(): Locator {
    return this.dialog.getByRole("textbox", {
      name: "Display Name",
      exact: true,
    });
  }

  get bannerButton(): Locator {
    return this.dialog.getByRole("button", {
      name: "Change profile banner",
      exact: true,
    });
  }

  get pictureButton(): Locator {
    return this.dialog.getByRole("button", {
      name: "Change profile picture",
      exact: true,
    });
  }

  get saveButton(): Locator {
    return this.dialog.getByRole("button", { name: "Save", exact: true });
  }

  get cancelButton(): Locator {
    return this.dialog.getByRole("button", { name: "Cancel", exact: true });
  }

  /** Opens the part of the form that has the X account. */
  async openSocialLinks(): Promise<void> {
    await this.dialog.getByRole("button", { name: /Social Link Tree/ }).click();
  }

  get verifyXHandleButton(): Locator {
    return this.dialog.getByRole("button", {
      name: "Verify X.com handle",
      exact: true,
    });
  }

  get fetchFromXButton(): Locator {
    return this.dialog.getByRole("button", { name: "Fetch from", exact: true });
  }

  /** The verified X handle. The button "Verify X.com handle" is not there then. */
  get xHandleField(): Locator {
    return this.dialog.getByRole("textbox", { name: "X.com", exact: true });
  }

  get unlinkXButton(): Locator {
    return this.dialog.getByRole("button", { name: "Unlink", exact: true });
  }

  message(text: string): Locator {
    return this.dialog.getByText(text, { exact: true });
  }
}
