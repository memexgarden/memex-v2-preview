import { describe, expect, it, vi } from "vitest";
import type { ResolveSharedInviteOutput } from "@app/common/features/sharing/types";
import { SharedInviteRouteLogic } from "./shared-invite-route-logic";

const INVITE_ID = "3f2b8c1e-6d4a-4f7b-9a53-0c1d2e3f4a5b";
const PUBLIC_VIEW: ResolveSharedInviteOutput = {
  kind: "public_resource",
  resourceType: "view",
  sharedResourceId: "shared-1",
  viewId: "view-1",
  accessMode: "public_link",
};

function createLogic(options: { key?: string; isSignedIn?: boolean } = {}) {
  const auth = {
    getCurrentAuthUser: vi.fn(async () =>
      options.isSignedIn ? { id: "user-1" } : null,
    ),
    ensureAnonymousUserForSharedInvite: vi.fn(async () => ({
      sharedInvite: PUBLIC_VIEW,
    })),
  };
  const search = { resolveSharedInvite: vi.fn(async () => PUBLIC_VIEW) };
  const navigate = vi.fn();
  const captureError = vi.fn();
  const logic = new SharedInviteRouteLogic({
    auth,
    errorHandling: { events: { emitDetached: captureError } },
    initialInputs: {
      key: options.key ?? "public-key",
      pathname: "/invite",
      searchString: "?key=public-key",
      search,
      navigate,
      buildAuthRedirectPath: () => "/sign-in",
    },
  } as never);
  return { logic, auth, search, navigate, captureError };
}

describe("SharedInviteRouteLogic", () => {
  it("claims a public invite for a visitor without an account", async () => {
    const { logic, auth, navigate } = createLogic();
    await logic.initialize();
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));

    expect(auth.ensureAnonymousUserForSharedInvite).toHaveBeenCalledWith({
      key: "public-key",
    });
    expect(navigate.mock.calls[0][0]).toContain("view-1");
    await logic.cleanup();
  });

  it("sends a visitor with a personal invite to the sign-in page", async () => {
    const { logic, auth, navigate } = createLogic({ key: INVITE_ID });
    await logic.initialize();
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));

    expect(navigate).toHaveBeenCalledWith("/sign-in", { replace: true });
    expect(auth.ensureAnonymousUserForSharedInvite).not.toHaveBeenCalled();
    await logic.cleanup();
  });

  it("does not make an anonymous account for a signed-in user", async () => {
    const { logic, auth, search, navigate } = createLogic({ isSignedIn: true });
    await logic.initialize();
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));

    expect(search.resolveSharedInvite).toHaveBeenCalledTimes(1);
    expect(auth.ensureAnonymousUserForSharedInvite).not.toHaveBeenCalled();
    await logic.cleanup();
  });

  it("shows and reports an anonymous claim that fails", async () => {
    const { logic, auth, navigate, captureError } = createLogic();
    auth.ensureAnonymousUserForSharedInvite.mockRejectedValueOnce(
      new Error("offline"),
    );
    await logic.initialize();
    await vi.waitFor(() => expect(logic.state.errorMessage).not.toBeNull());

    expect(captureError).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
    await logic.cleanup();
  });

  it("shows an unknown link of a visitor and reports nothing", async () => {
    const { logic, auth, navigate, captureError } = createLogic();
    auth.ensureAnonymousUserForSharedInvite.mockRejectedValueOnce(
      Object.assign(new Error("Shared invite not found"), {
        errorCode: "SHARED_INVITE_NOT_FOUND",
      }),
    );
    await logic.initialize();
    await vi.waitFor(() =>
      expect(logic.state.errorMessage).toBe(
        "Shared invite not found. This link may be invalid, expired, or has been revoked.",
      ),
    );

    expect(captureError).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    await logic.cleanup();
  });

  it("does not navigate when the page closes during the claim", async () => {
    const { logic, auth, navigate } = createLogic();
    const claim = Promise.withResolvers<{
      sharedInvite: ResolveSharedInviteOutput;
    }>();
    auth.ensureAnonymousUserForSharedInvite.mockReturnValueOnce(claim.promise);
    await logic.initialize();
    await vi.waitFor(() =>
      expect(auth.ensureAnonymousUserForSharedInvite).toHaveBeenCalled(),
    );

    await logic.cleanup();
    claim.resolve({ sharedInvite: PUBLIC_VIEW });
    await claim.promise;
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(navigate).not.toHaveBeenCalled();
  });

  it("reports an anonymous claim that fails after the page closed", async () => {
    const { logic, auth, navigate, captureError } = createLogic();
    const claim = Promise.withResolvers<never>();
    auth.ensureAnonymousUserForSharedInvite.mockReturnValueOnce(claim.promise);
    await logic.initialize();
    await vi.waitFor(() =>
      expect(auth.ensureAnonymousUserForSharedInvite).toHaveBeenCalled(),
    );

    await logic.cleanup();
    claim.reject(new Error("offline"));

    await vi.waitFor(() => expect(captureError).toHaveBeenCalledTimes(1));
    expect(navigate).not.toHaveBeenCalled();
  });
});
