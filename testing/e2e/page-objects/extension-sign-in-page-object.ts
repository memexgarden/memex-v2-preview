import type { Locator, Screen } from "e2e";

/**
 * The extension's own sign-in screen: options page route `#auth`
 * (client/src/features/auth/ui/index.tsx, rendered by the extension's
 * options.tsx). Locates by role and label only; never asserts.
 */
export class ExtensionSignInPageObject {
  readonly heading: Locator;
  readonly continueWithEmail: Locator;
  /** A provider that a server offers without a key of its own. */
  readonly continueWithProvider: Locator;
  readonly switchToLogIn: Locator;
  readonly email: Locator;
  readonly password: Locator;
  readonly logIn: Locator;
  /** What the screen shows once the extension is signed in. */
  readonly signedIn: Locator;
  /** The refusal a wrong email or password gets. */
  readonly error: Locator;

  constructor(readonly screen: Screen) {
    this.heading = screen.getByRole("heading", "Welcome to Memex");
    this.continueWithEmail = screen.getByRole("button", "Continue with email");
    this.continueWithProvider = screen.getByRole(
      "button",
      "Continue with ChatGPT",
    );
    this.switchToLogIn = screen.getByRole(
      "button",
      "Already have an account? Log in",
    );
    this.email = screen.getByRole("textbox", "Email");
    this.password = screen.getByLabel("Password");
    this.logIn = screen.getByRole("button", "Log in with email");
    this.signedIn = screen.getByRole("heading", "Login successful");
    this.error = screen.getByRole("alert");
  }

  /** Opens the email form in log-in mode (the screen starts in sign-up mode). */
  async openEmailLogIn(): Promise<void> {
    await this.continueWithEmail.tap();
    if (await this.switchToLogIn.isVisible()) {
      await this.switchToLogIn.tap();
    }
  }

  async logInWithEmail(email: string, password: string): Promise<void> {
    await this.openEmailLogIn();
    await this.email.fill(email);
    await this.password.fill(password);
    await this.logIn.tap();
  }
}
