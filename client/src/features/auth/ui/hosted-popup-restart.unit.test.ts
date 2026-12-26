// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://app.example.com/" }
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { createAuthBackground } from "../utils/test-auth-background";
import {
  closeAuthPages,
  createAuthPageLogic,
  stubLocationReplace,
} from "./test-auth-page-logic";

vi.mock("@/features/core/utils/api-url", async (importActual) => ({
  ...(await importActual<object>()),
  getClientPublicEndpoints: () => ({
    publicOrigin: "https://app.example.com",
    authUrl: "https://app.example.com/auth",
    providerRuntimeUrl: "https://provider.example.com",
  }),
  getMemexWebRuntimeConfig: () => null,
}));

beforeEach(() => {
  window.opener = {};
  window.history.replaceState(
    null,
    "",
    "/?mode=auth&requestId=r1&startOAuth=google",
  );
});

afterEach(async () => {
  await closeAuthPages();
  vi.unstubAllGlobals();
  window.opener = null;
  window.history.replaceState(null, "", "/");
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The page on the real auth Logic. Only the outside auth service is a fake. */
async function openPopupPage({ holdUserRead = false } = {}) {
  const outside = createAuthBackground({ isWebApp: true });
  const userRead = Promise.withResolvers<null>();
  const readUser = vi.spyOn(outside.deps.services.auth, "getCurrentUser");
  if (holdUserRead) readUser.mockReturnValueOnce(userRead.promise);
  onTestFinished(() => outside.logic.cleanup());
  const page = createAuthPageLogic({
    authModule: outside.logic.remoteInterface,
  });
  await page.logic.initialize();
  await vi.waitFor(() => expect(readUser).toHaveBeenCalled());
  return {
    ...page,
    outside,
    endUserRead: () => userRead.resolve(null),
    signInStarts: () =>
      outside.trace.filter((entry) => entry === "auth.signInWithOAuth google")
        .length,
  };
}

describe("hosted popup page that shows again", () => {
  it("starts the sign-in once when it closed during the user read", async () => {
    const { logic, endUserRead, signInStarts } = await openPopupPage({
      holdUserRead: true,
    });
    expect(signInStarts()).toBe(0);

    void logic.cleanup();
    await logic.initialize();
    endUserRead();
    await vi.waitFor(() => expect(signInStarts()).toBeGreaterThan(0));
    await settle();

    expect(signInStarts()).toBe(1);
    expect(window.location.search).toBe("?mode=auth&requestId=r1");
  });

  it("starts the sign-in when the user read ended while it was closed", async () => {
    const { logic, endUserRead, signInStarts } = await openPopupPage({
      holdUserRead: true,
    });

    await logic.cleanup();
    endUserRead();
    await settle();
    expect(signInStarts()).toBe(0);
    await logic.initialize();

    await vi.waitFor(() => expect(signInStarts()).toBe(1));
  });

  it("stays open when the sign-in of the earlier run fails", async () => {
    const replace = stubLocationReplace();
    const { logic, outside, endUserRead, captureError, signInStarts } =
      await openPopupPage({ holdUserRead: true });
    const endSignIn = outside.hold("auth.signInWithOAuth");
    outside.failures.set("auth.signInWithOAuth", new Error("Denied"));
    endUserRead();
    await vi.waitFor(() => expect(signInStarts()).toBe(1));

    void logic.cleanup();
    await logic.initialize();
    endSignIn();
    await vi.waitFor(() => expect(captureError).toHaveBeenCalledOnce());
    await settle();

    expect(signInStarts()).toBe(1);
    expect(replace).not.toHaveBeenCalled();
  });

  it("reports a sign-in that fails after the page closed", async () => {
    const replace = stubLocationReplace();
    const { logic, outside, captureError, signInStarts, endUserRead } =
      await openPopupPage({ holdUserRead: true });
    const endSignIn = outside.hold("auth.signInWithOAuth");
    outside.failures.set("auth.signInWithOAuth", new Error("Denied"));
    endUserRead();
    await vi.waitFor(() => expect(signInStarts()).toBe(1));

    void logic.cleanup();
    endSignIn();

    await vi.waitFor(() => expect(captureError).toHaveBeenCalledOnce());
    await settle();
    expect(replace).not.toHaveBeenCalled();
  });
});
