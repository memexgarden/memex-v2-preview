// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AuthPage, type AuthPageProps } from "@/features/auth/ui";
import { renderInApp } from "@/features/core/logic/use-logic-test-app";
import { ThemeProvider } from "@/features/ui-theme/ui/provider";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

const WAITING = {
  status: "waiting_for_user" as const,
  userCode: "AB-12",
  verificationUrl: "https://provider.example.com/device",
};

function createLoginService(status: object = WAITING) {
  return {
    resume: () => true,
    start: () => Effect.succeed(status as typeof WAITING),
    getStatus: () => Effect.succeed(status as typeof WAITING),
    submitCode: vi.fn(() => Effect.succeed(status as typeof WAITING)),
    complete: () => Effect.void,
    cancel: vi.fn(() => Effect.void),
    copyAndOpen: vi.fn(async () => {}),
    open: vi.fn(),
  };
}

async function renderPage(overrides: Partial<AuthPageProps> = {}) {
  const authService = {
    authWithEmailAndPassword: vi.fn(async () => {
      throw new Error("Refused");
    }),
    sendPasswordResetEmail: vi.fn(async () => {}),
    updatePassword: vi.fn(async () => {}),
    readSessionUserId: () => Effect.succeed("account"),
    fetchSignInMethodsForEmail: async () => [],
    signInWithOAuth: vi.fn(async () => undefined),
  };
  // The page reads the current session after the first render.
  await act(async () => {
    renderInApp(
      <ThemeProvider theme="light">
        <AuthPage
          logger={{} as never}
          authService={authService}
          {...overrides}
        />
      </ThemeProvider>,
    );
  });
  return authService;
}

const click = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const isDisabled = (name: string) =>
  screen.getByRole<HTMLButtonElement>("button", { name }).disabled;

describe("AuthPage pairing panel", () => {
  it.each([
    ["ChatGPT", "chatgptLogin"],
    ["Grok", "grokLogin"],
  ] as const)(
    "shows the %s code, copies it and goes back",
    async (name, input) => {
      const service = createLoginService();
      await renderPage({ [input]: service });

      expect(screen.getByText(`Connect ${name}`)).toBeTruthy();
      expect(screen.getByText("AB-12")).toBeTruthy();
      await click(`Copy code & open ${name}`);
      expect(service.copyAndOpen).toHaveBeenCalledOnce();

      await click("Back to sign-in");
      expect(service.cancel).toHaveBeenCalledOnce();
      expect(screen.queryByText("AB-12")).toBeNull();
      expect(screen.getByText("Welcome to Memex")).toBeTruthy();
    },
  );

  it.each([
    ["chatgptLogin", "Copy code & open ChatGPT"],
    ["grokLogin", "Copy code & open Grok"],
  ] as const)(
    "blocks the copy without an address (%s)",
    async (input, name) => {
      await renderPage({
        [input]: createLoginService({
          status: "waiting_for_user",
          userCode: "AB-12",
        }),
      });

      expect(isDisabled(name)).toBe(true);
    },
  );

  it.each(["chatgptLogin", "claudeLogin", "grokLogin"] as const)(
    "shows a spinner only while %s can still finish",
    async (input) => {
      await renderPage({ [input]: createLoginService({ status: "pending" }) });
      expect(screen.getAllByRole("status").length).toBeGreaterThan(0);
      cleanup();

      await renderPage({ [input]: createLoginService({ status: "expired" }) });
      expect(screen.queryByRole("status")).toBeNull();
      expect(screen.getByRole("alert")).toBeTruthy();
    },
  );

  it("takes the Claude code in two steps", async () => {
    const service = createLoginService();
    await renderPage({ claudeLogin: service });
    await click("Open Claude");
    expect(service.open).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();

    type("Claude authorization code", " code-1 ");
    await click("Continue");

    expect(service.submitCode).toHaveBeenCalledExactlyOnceWith("code-1");
    expect(screen.queryByLabelText("Claude authorization code")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Back to sign-in" }),
    ).toBeTruthy();
  });
});

describe("AuthPage email form", () => {
  it("opens on request and enables sign-up for equal passwords", async () => {
    const authService = await renderPage();
    expect(screen.queryByLabelText("Email")).toBeNull();
    await click("Continue with email");

    type("Email", "ada@example.com");
    type("Password", "secret");
    type("Confirm password", "other");
    expect(screen.getByText("Passwords must match.")).toBeTruthy();
    expect(isDisabled("Sign up with email")).toBe(true);

    type("Confirm password", "secret");
    expect(screen.queryByText("Passwords must match.")).toBeNull();
    await click("Sign up with email");
    expect(
      authService.authWithEmailAndPassword,
    ).toHaveBeenCalledExactlyOnceWith("ada@example.com", "secret", "signup");
    expect(screen.getByRole("alert").textContent).toBe("Refused");
  });

  it("switches between login, sign-up and the password reset", async () => {
    const authService = await renderPage();
    await click("Continue with email");
    expect(screen.queryByText("Forgot password?")).toBeNull();

    await click("Already have an account? Log in");
    expect(screen.queryByLabelText("Confirm password")).toBeNull();
    expect(isDisabled("Log in with email")).toBe(false);

    await click("Forgot password?");
    expect(screen.queryByLabelText("Password")).toBeNull();
    expect(isDisabled("Send reset link")).toBe(true);
    type("Email", "ada@example.com");
    await click("Send reset link");
    expect(authService.sendPasswordResetEmail).toHaveBeenCalledOnce();

    await click("Back to Login");
    expect(
      screen.getByRole("button", { name: "Log in with email" }),
    ).toBeTruthy();
  });

  it("asks only for the new password in recovery mode", async () => {
    window.history.replaceState(null, "", "/?mode=recovery");
    await renderPage();

    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(isDisabled("Update password")).toBe(true);
    type("Password", "secret");
    type("Confirm password", "secret");
    expect(isDisabled("Update password")).toBe(false);
  });

  it("offers only the account form for the first admin", async () => {
    await renderPage({
      instanceAdminSetup: {
        needsAdmin: async () => true,
        createAdmin: async () => {},
      },
    });

    expect(screen.getByText("Create your admin account")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Create admin account" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Continue with email" }),
    ).toBeNull();
  });
});
