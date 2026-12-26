// @vitest-environment jsdom
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AuthPageLogicDependencies } from "./logic-types";
import { createAuthFormLogic, deferred } from "./test-auth-form-logic";

const closeWindow = vi.fn();

beforeEach(() => {
  closeWindow.mockReset();
  vi.spyOn(window, "close").mockImplementation(closeWindow);
});

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

/** The form for a new password, opened with the given account signed in. */
async function openRecoveryForm(
  readSessionUserId: AuthPageLogicDependencies["authService"]["readSessionUserId"] = () =>
    Effect.succeed("account"),
) {
  window.history.replaceState(null, "", "/?mode=recovery");
  const form = createAuthFormLogic();
  Object.assign(form.authService, { readSessionUserId });
  await form.logic.initialize();
  return form;
}

function fillIn(
  { logic }: ReturnType<typeof createAuthFormLogic>,
  {
    password = "secret-password",
    confirm = password,
  }: { password?: string; confirm?: string } = {},
) {
  logic.setEmail("ada@example.com");
  logic.setPassword(password);
  logic.setPasswordConfirm(confirm);
}

describe("auth form password checks", () => {
  it("asks for the confirmation, then for a match, before a sign-up request", async () => {
    const form = createAuthFormLogic();
    fillIn(form, { confirm: "" });

    await form.logic.submitEmailPassword();
    expect(form.logic.state.error).toBe("Please confirm your password.");

    form.logic.setPasswordConfirm("other");
    expect(form.logic.state.error).toBeNull();
    await form.logic.submitEmailPassword();
    expect(form.logic.state.error).toBe("Passwords do not match.");

    form.logic.setPassword("other");
    expect(form.logic.state.error).toBeNull();
    expect(form.authService.authWithEmailAndPassword).not.toHaveBeenCalled();
  });

  it("asks for twelve characters for the first admin only", async () => {
    const createAdmin = vi.fn(async () => {});
    const form = createAuthFormLogic({
      instanceAdminSetup: { needsAdmin: async () => true, createAdmin },
    });
    await form.logic.initialize();
    fillIn(form, { password: "eleven-char" });

    await form.logic.submitEmailPassword();
    expect(form.logic.state.error).toBe("Use at least 12 characters.");
    expect(createAdmin).not.toHaveBeenCalled();
    form.logic.setPassword("twelve-chars");
    expect(form.logic.state.error).toBeNull();
  });

  it("keeps an error that is not about the password while the user types", async () => {
    window.history.replaceState(null, "", "/?error=Denied");
    const { logic } = createAuthFormLogic();
    await logic.initialize();

    logic.setPassword("a");

    expect(logic.state.error).toBe("Denied");
    window.history.replaceState(null, "", "/");
  });

  it("does not check the confirmation at login", async () => {
    const form = createAuthFormLogic();
    form.logic.setMode("login");
    fillIn(form, { confirm: "" });

    await form.logic.submitEmailPassword();

    expect(
      form.authService.authWithEmailAndPassword,
    ).toHaveBeenCalledExactlyOnceWith(
      "ada@example.com",
      "secret-password",
      "login",
    );
  });
});

describe("auth form email sign-in", () => {
  it("reports a new user, and keeps the page open", async () => {
    const form = createAuthFormLogic();
    fillIn(form);

    await form.logic.submitEmailPassword();

    expect(form.onSuccess).toHaveBeenCalledExactlyOnceWith({ isNewUser: true });
    expect(form.logic.state).toMatchObject({
      success: true,
      signInState: "success",
    });
    expect(closeWindow).not.toHaveBeenCalled();
  });

  it("closes the page after a returning user signs in, once", async () => {
    const form = createAuthFormLogic();
    form.authService.authWithEmailAndPassword.mockResolvedValue(
      undefined as never,
    );
    form.logic.setMode("login");
    fillIn(form);

    await form.logic.submitEmailPassword();
    await form.logic.submitEmailPassword();

    expect(form.onSuccess).toHaveBeenCalledExactlyOnceWith({});
    expect(closeWindow).toHaveBeenCalledOnce();
  });

  it.each(["email", "google"])(
    "keeps the form with the error when the host refuses a sign-in with %s",
    async (method) => {
      const form = createAuthFormLogic();
      form.onSuccess.mockImplementationOnce(() => {
        throw new Error("Host failed");
      });
      form.authService.signInWithOAuth.mockResolvedValue({
        isNewUser: false,
      } as never);
      const signIn = () =>
        method === "email"
          ? form.logic.submitEmailPassword()
          : form.logic.signInWithOAuth("google");
      fillIn(form);

      await signIn();
      expect(form.logic.state).toMatchObject({
        success: false,
        error: "Host failed",
        isLoading: false,
      });
      expect(closeWindow).not.toHaveBeenCalled();

      await signIn();
      expect(form.logic.state).toMatchObject({ success: true, error: null });
      expect(form.onSuccess).toHaveBeenCalledTimes(2);
    },
  );

  it("reports success each time without a success page when the caller asks", async () => {
    const form = createAuthFormLogic({ disableSuccessState: true });
    fillIn(form);

    await form.logic.submitEmailPassword();

    expect(form.logic.state.success).toBe(false);
    expect(form.onSuccess).toHaveBeenCalledOnce();
    expect(closeWindow).not.toHaveBeenCalled();
  });

  it("shows a failed sign-in, with a default text for an error without a message", async () => {
    const form = createAuthFormLogic();
    form.authService.authWithEmailAndPassword
      .mockRejectedValueOnce(new Error("Wrong password"))
      .mockRejectedValueOnce({ code: "unknown" });
    fillIn(form);

    await form.logic.submitEmailPassword();
    expect(form.logic.state).toMatchObject({
      error: "Wrong password",
      signInError: "Wrong password",
      signInState: "error",
    });

    await form.logic.submitEmailPassword();
    expect(form.logic.state.error).toBe("Authentication failed");
  });

  it("creates the admin account, then signs in as a login", async () => {
    const calls: unknown[][] = [];
    const form = createAuthFormLogic({
      instanceAdminSetup: {
        needsAdmin: async () => true,
        createAdmin: async (...args) => {
          calls.push(["createAdmin", ...args]);
        },
      },
    });
    form.authService.authWithEmailAndPassword.mockImplementationOnce((async (
      ...args: unknown[]
    ) => {
      calls.push(["signIn", ...args, form.logic.state.mode]);
      throw new Error("Offline");
    }) as never);
    await form.logic.initialize();
    expect(form.logic.state).toMatchObject({
      mode: "create-admin",
      isEmailFormOpen: true,
      preflightStage: "ready",
    });
    fillIn(form);

    await form.logic.submitEmailPassword();

    expect(calls).toEqual([
      ["createAdmin", "ada@example.com", "secret-password"],
      ["signIn", "ada@example.com", "secret-password", "login", "login"],
    ]);
    expect(form.logic.state).toMatchObject({
      mode: "login",
      passwordConfirm: "",
      error: "Offline",
    });
  });

  it("finishes the sign-in after the new admin account when the page closes", async () => {
    const created = deferred();
    const form = createAuthFormLogic({
      instanceAdminSetup: {
        needsAdmin: async () => true,
        createAdmin: () => created.promise,
      },
    });
    await form.logic.initialize();
    fillIn(form);
    const submitting = form.logic.submitEmailPassword();

    await form.logic.cleanup();
    created.resolve();
    await submitting;

    expect(form.authService.authWithEmailAndPassword).toHaveBeenCalledOnce();
  });

  it("does not close a window whose form closed during the sign-in", async () => {
    const signedIn = deferred<never>();
    const form = createAuthFormLogic();
    form.authService.authWithEmailAndPassword.mockReturnValueOnce(
      signedIn.promise,
    );
    form.logic.setMode("login");
    fillIn(form);
    const submitting = form.logic.submitEmailPassword();

    await form.logic.cleanup();
    signedIn.resolve(undefined as never);
    await submitting;

    expect(form.onSuccess).toHaveBeenCalledOnce();
    expect(closeWindow).not.toHaveBeenCalled();
  });

  it.each([
    {
      request: "sendPasswordResetEmail" as const,
      open: async () => {
        const form = createAuthFormLogic();
        form.logic.setMode("forgot-password");
        return form;
      },
      report: "Failed to send the password reset email",
    },
    {
      request: "updatePassword" as const,
      open: () => openRecoveryForm(),
      report: "Failed to save the new password",
    },
  ])(
    "shows and reports a failed $request",
    async ({ request, open, report }) => {
      const form = await open();
      const error = new Error("Offline");
      form.authService[request].mockRejectedValueOnce(error);
      fillIn(form);

      await form.logic[request]();

      expect(form.logic.state.error).toBe("Offline");
      expect(form.logger.error).toHaveBeenCalledExactlyOnceWith(report, {
        error,
      });
    },
  );

  it("sends the reset email from the forgot-password form", async () => {
    const form = createAuthFormLogic();
    form.logic.setMode("forgot-password");
    form.logic.submitEmailForm();
    expect(form.authService.sendPasswordResetEmail).not.toHaveBeenCalled();

    form.logic.setEmail("ada@example.com");
    await form.logic.sendPasswordResetEmail();

    expect(form.authService.sendPasswordResetEmail).toHaveBeenCalledOnce();
    expect(form.logic.state.passwordResetSent).toBe(true);
  });

  it("updates the password in recovery mode only", async () => {
    const signInForm = createAuthFormLogic();
    fillIn(signInForm);
    await signInForm.logic.updatePassword();
    expect(signInForm.authService.updatePassword).not.toHaveBeenCalled();

    const form = await openRecoveryForm();
    fillIn(form, { confirm: "other" });
    await form.logic.updatePassword();
    expect(form.logic.state.error).toBe("Passwords do not match.");
    form.logic.setPasswordConfirm("secret-password");
    await form.logic.updatePassword();

    expect(form.authService.updatePassword).toHaveBeenCalledExactlyOnceWith(
      "secret-password",
      { userId: "account" },
    );
    expect(form.onSuccess).toHaveBeenCalledExactlyOnceWith({});
  });

  it("sets no password when nobody was signed in as the form opened", async () => {
    const form = await openRecoveryForm(() =>
      Effect.fail(new Error("No user logged in")),
    );
    // Another account signs in later, in another tab.
    Object.assign(form.authService, {
      readSessionUserId: () => Effect.succeed("next"),
    });
    fillIn(form);

    await form.logic.updatePassword();

    expect(form.logic.state.error).toBe("No user logged in");
    expect(form.authService.updatePassword).not.toHaveBeenCalled();
    expect(form.onSuccess).not.toHaveBeenCalled();
  });

  it("shows and reports why the account of the form is unknown", async () => {
    const error = new Error("Auth session lookup timed out");
    const form = await openRecoveryForm(() => Effect.fail(error));
    fillIn(form);

    await form.logic.updatePassword();

    expect(form.logic.state.error).toBe(error.message);
    expect(form.logger.error).toHaveBeenCalledExactlyOnceWith(
      "Failed to save the new password",
      { error },
    );
    expect(form.authService.updatePassword).not.toHaveBeenCalled();
  });
});

describe("auth form provider sign-in", () => {
  it("keeps the provider pending while the browser leaves the page", async () => {
    const { logic, authService } = createAuthFormLogic();

    await logic.signInWithOAuth("google");

    expect(authService.signInWithOAuth).toHaveBeenCalledExactlyOnceWith(
      "google",
    );
    expect(logic.state).toMatchObject({
      isLoading: true,
      pendingOAuthProvider: "google",
      oauthState: "success",
    });
    await logic.signInWithOAuth("apple");
    expect(authService.signInWithOAuth).toHaveBeenCalledOnce();
  });

  it("reports a sign-in that finishes on this page", async () => {
    const form = createAuthFormLogic();
    const result = { isNewUser: false, user: null };
    form.authService.signInWithOAuth.mockResolvedValueOnce(result as never);

    await form.logic.signInWithOAuth("google");

    expect(form.onSuccess).toHaveBeenCalledExactlyOnceWith(result);
    expect(form.logic.state).toMatchObject({
      isLoading: false,
      pendingOAuthProvider: null,
    });
  });

  it("shows a failed provider sign-in and frees the form", async () => {
    const { logic, authService } = createAuthFormLogic();
    authService.signInWithOAuth.mockRejectedValueOnce(new Error("Denied"));

    await logic.signInWithOAuth("google");

    expect(logic.state).toMatchObject({
      error: "Denied",
      oauthError: "Denied",
      isLoading: false,
      pendingOAuthProvider: null,
    });
  });

  it("uses the native bridge for the providers that it supports", async () => {
    const requestOAuth = vi.fn(async () => ({ isNewUser: false }));
    const form = createAuthFormLogic({
      oauthMode: "mobile-bridge",
      mobileOAuthBridge: { requestOAuth },
    });

    await form.logic.signInWithOAuth("apple");

    expect(requestOAuth).toHaveBeenCalledExactlyOnceWith("apple");
    expect(form.authService.signInWithOAuth).not.toHaveBeenCalled();
    expect(form.onSuccess).toHaveBeenCalledOnce();
    expect(closeWindow).not.toHaveBeenCalled();
  });

  it("shows an error when the native bridge is missing", async () => {
    const { logic } = createAuthFormLogic({ oauthMode: "mobile-bridge" });

    await logic.signInWithOAuth("google");

    expect(logic.state.error).toBe("Missing mobile OAuth bridge");
  });

  const conflict = (email?: string) => ({
    code: "auth/account-exists-with-different-credential",
    message: "Conflict",
    customData: { email },
  });

  it.each([
    [
      ["google.com", "password", "other.com"],
      "An account with this email already exists using: Google, Email/Password, other.com. Please sign in with that method first, then you can link additional sign-in methods in your account settings.",
    ],
    [[], "Unable to determine existing sign-in methods for this account."],
  ])("explains an account conflict (%j)", async (methods, message) => {
    const { logic, authService } = createAuthFormLogic();
    authService.signInWithOAuth.mockRejectedValueOnce(
      conflict("ada@example.com"),
    );
    authService.fetchSignInMethodsForEmail.mockResolvedValueOnce(methods);

    await logic.signInWithOAuth("github" as never);

    expect(
      authService.fetchSignInMethodsForEmail,
    ).toHaveBeenCalledExactlyOnceWith("ada@example.com");
    expect(logic.state).toMatchObject({
      error: message,
      oauthError: message,
      pendingOAuthProvider: null,
    });
  });

  it("explains an account conflict without an email", async () => {
    const { logic, authService } = createAuthFormLogic();
    authService.signInWithOAuth.mockRejectedValueOnce(conflict());

    await logic.signInWithOAuth("google");

    expect(authService.fetchSignInMethodsForEmail).not.toHaveBeenCalled();
    expect(logic.state.error).toBe(
      "This account is already registered with a different sign-in method. Please use the original sign-in method.",
    );
  });
});

describe("auth form help", () => {
  it("logs and shows a failed support chat", async () => {
    const failure = new Error("Chat blocked");
    const onHelpClick: AuthPageLogicDependencies["onHelpClick"] = vi.fn(
      async () => {
        throw failure;
      },
    );
    const { logic, logger } = createAuthFormLogic({ onHelpClick });
    const anchor = document.createElement("button");

    logic.handleHelpClick({ currentTarget: anchor });
    await vi.waitFor(() => expect(logic.state.helpState).toBe("error"));

    expect(onHelpClick).toHaveBeenCalledExactlyOnceWith(anchor);
    expect(logic.state.helpError).toBe("Chat blocked");
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      "Failed to open support chat",
      { error: failure },
    );
  });
});

it("logs a late support failure without changing the restarted form", async () => {
  const chat = deferred();
  const { logic, logger } = createAuthFormLogic({
    onHelpClick: () => chat.promise,
  });
  await logic.initialize();
  logic.handleHelpClick({ currentTarget: document.createElement("button") });
  await logic.cleanup();
  await logic.initialize();
  const failure = new Error("Chat blocked");
  chat.reject(failure);
  await vi.waitFor(() =>
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      "Failed to open support chat",
      { error: failure },
    ),
  );
  expect(logic.state.helpError).toBeNull();
  await logic.cleanup();
});
