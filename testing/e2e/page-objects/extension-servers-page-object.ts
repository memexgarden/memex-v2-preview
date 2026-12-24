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
  /** The refusal shown when a server cannot be added. */
  readonly error: Locator;

  constructor(readonly screen: Screen) {
    this.heading = screen.getByRole("heading", "Memex servers");
    this.address = screen.getByRole("textbox", "Self-hosted Memex address");
    this.addServer = screen.getByRole("button", "Add server");
    this.check = screen.getByRole("button", { name: "Check", exact: true });
    this.signIn = screen.getByRole("button", { name: "Sign in", exact: true });
    this.error = screen.getByRole("main").getByRole("alert");
  }

  /** A listed server, by its address as the page shows it. */
  server(address: string): Locator {
    return this.screen.getByText(address, { exact: true });
  }

  async add(address: string): Promise<void> {
    await this.address.fill(address);
    await this.addServer.tap();
  }
}
