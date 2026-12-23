import type { Device } from "@e2e-dev/mobile";
import type { Locator, Screen } from "e2e";

/**
 * The sign-in page inside the app's dashboard WebView, as a fresh install
 * shows it.
 */
export class MobileSignInPageObject {
  readonly #screen: Screen;
  readonly #device: Device;

  constructor(screen: Screen, device: Device) {
    this.#screen = screen;
    this.#device = device;
  }

  get heading(): Locator {
    return this.#screen.getByText("Welcome to Memex");
  }

  get continueWithEmailButton(): Locator {
    return this.#screen.getByRole("button", "Continue with email");
  }

  /** The email form opens on sign-up; this switches it to log-in. */
  get switchToLogInButton(): Locator {
    return this.#screen.getByRole("button", "Already have an account? Log in");
  }

  // iOS names the fields by their label; Android's WebView tree keeps the
  // label beside the field and names it by its placeholder only.
  get emailField(): Locator {
    return this.#screen
      .getByRole("textbox", "Email")
      .or(this.#screen.getByPlaceholder("Email"));
  }

  get passwordField(): Locator {
    return this.#screen
      .getByRole("textbox", "Password")
      .or(this.#screen.getByPlaceholder("Password"));
  }

  get logInButton(): Locator {
    return this.#screen.getByRole("button", "Log in with email");
  }

  get connectSelfHostedInstanceButton(): Locator {
    return this.#screen.getByRole("button", "Connect self-hosted instance");
  }

  // iOS drops a tap that arrives within about a second after the WebView first
  // shows its page: the page gets no touch event. The button only opens the
  // form, so a second tap is safe.
  async openEmailLogIn(): Promise<void> {
    await this.continueWithEmailButton.tap();
    try {
      await this.switchToLogInButton.waitFor({
        state: "visible",
        timeout: 5_000,
      });
    } catch {
      await this.continueWithEmailButton.tap();
    }
    await this.switchToLogInButton.tap();
  }

  async signIn(credentials: {
    email: string;
    password: string;
  }): Promise<void> {
    await this.emailField.fill(credentials.email);
    await this.passwordField.fill(credentials.password);
    // The keyboard covers the button on a phone.
    await this.#device.dismissKeyboard();
    await this.logInButton.tap();
  }
}
