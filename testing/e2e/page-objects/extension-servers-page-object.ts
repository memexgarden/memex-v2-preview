import type { Locator, Screen } from "e2e";

/**
 * The extension's "Memex servers" page (options route `#instances`): the
 * servers this extension can store data on, and the form to add a
 * self-hosted one. Locates by role and name only; never asserts.
 */
export class ExtensionServersPageObject {
  readonly heading: Locator;
  readonly address: Locator;
  readonly addServer: Locator;
  readonly check: Locator;
  /** Opens the pairing page of the listed self-hosted server. */
  readonly signIn: Locator;
  /** The controls of the last listed server, which is the last added one. */
  readonly last: { signIn: Locator; check: Locator; remove: Locator };
  /** Asks the active server to update; only an instance admin sees it. */
  readonly updateServer: Locator;
  readonly updateRequired: Locator;
  readonly updating: Locator;
  /** Shown once after the extension followed an update to its end. */
  readonly updated: Locator;
  /** The refusal shown when a server cannot be added. */
  readonly error: Locator;

  constructor(readonly screen: Screen) {
    this.heading = screen.getByRole("heading", "Memex servers");
    this.address = screen.getByRole("textbox", "Self-hosted Memex address");
    this.addServer = screen.getByRole("button", "Add server");
    this.check = screen.getByRole("button", { name: "Check", exact: true });
    this.signIn = screen.getByRole("button", { name: "Sign in", exact: true });
    this.last = {
      signIn: this.signIn.last(),
      check: this.check.last(),
      remove: screen
        .getByRole("button", { name: "Remove", exact: true })
        .last(),
    };
    this.updateServer = screen.getByRole("button", "Update server");
    this.updateRequired = screen.getByText("Server update required", {
      exact: true,
    });
    this.updating = screen.getByText("Updating the server", { exact: true });
    this.updated = screen.getByText("Server updated", { exact: true });
    this.error = screen.getByRole("main").getByRole("alert");
  }

  /** A listed server, by its address as the page shows it. */
  server(address: string): Locator {
    return this.screen.getByText(address, { exact: true });
  }

  /** The version line of a listed server, with the answer of its last check. */
  version(version: string): Locator {
    return this.screen.getByText(new RegExp(`^Server ${version}`));
  }

  async add(address: string): Promise<void> {
    await this.address.fill(address);
    await this.addServer.tap();
  }
}
