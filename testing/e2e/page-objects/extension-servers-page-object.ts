import type { Locator } from "e2e";

interface Queries<Control> {
  getByRole(
    role: "alert" | "button" | "heading" | "main" | "textbox",
    options?: { name: string; exact?: boolean },
  ): Control;
}

interface ServersScreen<Control> extends Queries<Control> {
  getByText(text: string | RegExp, options?: { exact: boolean }): Control;
}

interface ServersControl<Control> extends Queries<Control> {
  last(): Control;
  fill(value: string): Promise<unknown>;
  tap(): Promise<unknown>;
}

/**
 * The extension's "Memex servers" page (options route `#instances`): the
 * servers this extension can store data on, and the form to add a
 * self-hosted one. Locates by role and name only; never asserts. The type of
 * its controls is open, because a restarted browser has no e2e `Screen`.
 */
export class ExtensionServersPageObject<
  Control extends ServersControl<Control> = Locator,
> {
  readonly heading: Control;
  readonly address: Control;
  readonly addServer: Control;
  readonly check: Control;
  /** Opens the pairing page of the listed self-hosted server. */
  readonly signIn: Control;
  /** The controls of the last listed server, which is the last added one. */
  readonly last: { signIn: Control; check: Control; remove: Control };
  /** Asks the active server to update; only an instance admin sees it. */
  readonly updateServer: Control;
  readonly updateRequired: Control;
  readonly updating: Control;
  /** Shown once after the extension followed an update to its end. */
  readonly updated: Control;
  /** The refusal shown when a server cannot be added. */
  readonly error: Control;

  constructor(readonly screen: ServersScreen<Control>) {
    this.heading = screen.getByRole("heading", { name: "Memex servers" });
    this.address = screen.getByRole("textbox", {
      name: "Self-hosted Memex address",
    });
    this.addServer = screen.getByRole("button", { name: "Add server" });
    this.check = screen.getByRole("button", { name: "Check", exact: true });
    this.signIn = screen.getByRole("button", { name: "Sign in", exact: true });
    this.last = {
      signIn: this.signIn.last(),
      check: this.check.last(),
      remove: screen
        .getByRole("button", { name: "Remove", exact: true })
        .last(),
    };
    this.updateServer = screen.getByRole("button", { name: "Update server" });
    this.updateRequired = screen.getByText("Server update required", {
      exact: true,
    });
    this.updating = screen.getByText("Updating the server", { exact: true });
    this.updated = screen.getByText("Server updated", { exact: true });
    this.error = screen.getByRole("main").getByRole("alert");
  }

  /** A listed server, by its address as the page shows it. */
  server(address: string): Control {
    return this.screen.getByText(address, { exact: true });
  }

  /** The version line of a listed server, with the answer of its last check. */
  version(version: string): Control {
    return this.screen.getByText(new RegExp(`^Server ${version}`));
  }

  async add(address: string): Promise<void> {
    await this.address.fill(address);
    await this.addServer.tap();
  }
}
