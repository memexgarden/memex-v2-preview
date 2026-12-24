// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://app.example.com/" }
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { deferred } from "./test-auth-form-logic";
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

describe("hosted popup page that shows again", () => {
  it("starts the sign-in once when it closed during the user read", async () => {
    const user = deferred<unknown>();
    const { logic, auth } = createAuthPageLogic();
    auth.getCurrentAuthUser.mockReturnValue(user.promise);
    await logic.initialize();
    expect(auth.requestOAuth).not.toHaveBeenCalled();

    void logic.cleanup();
    await logic.initialize();
    user.resolve(null);
    await vi.waitFor(() => expect(auth.requestOAuth).toHaveBeenCalled());
    await settle();

    expect(auth.requestOAuth).toHaveBeenCalledOnce();
    expect(window.location.search).toBe("?mode=auth&requestId=r1");
  });

  it("starts the sign-in when the user read ended while it was closed", async () => {
    const user = deferred<unknown>();
    const { logic, auth } = createAuthPageLogic();
    auth.getCurrentAuthUser.mockReturnValueOnce(user.promise);
    await logic.initialize();

    await logic.cleanup();
    user.resolve(null);
    await settle();
    expect(auth.requestOAuth).not.toHaveBeenCalled();
    await logic.initialize();

    await vi.waitFor(() => expect(auth.requestOAuth).toHaveBeenCalledOnce());
  });

  it("stays open when the sign-in of the earlier run fails", async () => {
    const replace = stubLocationReplace();
    const request = deferred<unknown>();
    const { logic, auth } = createAuthPageLogic();
    auth.requestOAuth.mockReturnValue(request.promise);
    await logic.initialize();
    await vi.waitFor(() => expect(auth.requestOAuth).toHaveBeenCalledOnce());

    void logic.cleanup();
    await logic.initialize();
    request.reject(new Error("Denied"));
    await settle();

    expect(replace).not.toHaveBeenCalled();
  });
});
