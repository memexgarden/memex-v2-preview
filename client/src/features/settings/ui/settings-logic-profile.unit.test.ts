import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getMemexUserAvatarUrl,
  getMemexUserBannerUrl,
} from "@app/common/features/core/utils/settings/memex-user-avatar-url";
import { DEFAULT_USER_PROFILE_SOCIAL_LINKS } from "@app/common/features/users/types";
import { createSettingsLogic, savedUser, settled } from "./test-settings-logic";

afterEach(() => {
  vi.unstubAllGlobals();
});

const PROFILE_USER = {
  id: "user-1",
  name: " Ada ",
  bio: "Writer",
  memexHandle: "adalovelace",
  twitterHandle: "ada_x",
  socialLinks: {
    ...DEFAULT_USER_PROFILE_SOCIAL_LINKS,
    website: "https://ada.example",
    other: ["https://other.example"],
  },
};

const PUBLIC_PROFILE = {
  userId: "user-1",
  name: "Ada Public",
  bio: "Public bio",
  socials: {
    memex: "adalovelace",
    x_com: "ada_x",
    website: "https://public.example",
    facebook: "",
    reddit: "",
    tiktok: "",
    instagram: "",
    substack: "",
    youtube: "",
    other: [],
  },
};

/** What the link window sends for the account of the settings page. */
const LINKED_SESSION = {
  accessToken: `header.${btoa(JSON.stringify({ sub: "user-1" }))}.signature`,
  providerToken: "linked-token",
};

/** Stubs `window` with a popup and listeners that are removed by exact handler. */
function installLinkWindow() {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  let tick: (() => void) | null = null;
  const popup = {
    closed: false,
    close: vi.fn(() => {
      popup.closed = true;
    }),
    location: { href: "https://x.example/oauth" },
  };
  const open = vi.fn((_url: string) => popup);
  vi.stubGlobal("window", {
    location: {
      origin: "https://memex.example",
      href: "https://memex.example/settings",
    },
    open,
    addEventListener: (name: string, handler: (event: unknown) => void) => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)!.add(handler);
    },
    removeEventListener: (name: string, handler: (event: unknown) => void) => {
      listeners.get(name)?.delete(handler);
    },
    setInterval: (callback: () => void) => {
      tick = callback;
      return 1;
    },
    clearInterval: () => {
      tick = null;
    },
  });
  const start = () => new URL(open.mock.calls[0][0]);
  return {
    popup,
    open,
    listenerCount: (name: string) => listeners.get(name)?.size ?? 0,
    tick: () => tick?.(),
    hasTimer: () => tick != null,
    sendMessage: (data: Record<string, unknown>) => {
      const url = start();
      const requestId = [...url.searchParams.values()][0];
      for (const handler of listeners.get("message") ?? []) {
        handler({ origin: url.origin, data: { requestId, ...data } });
      }
    },
  };
}

describe("SettingsLogic profile edit", () => {
  it("starts an edit from the user, then from the loaded public profile", async () => {
    const { logic, bgModules, globalLogic } = createSettingsLogic();
    await logic.initialize();
    const load = Promise.withResolvers<typeof PUBLIC_PROFILE>();
    bgModules.userProfile.fetchCurrentPublicProfile.mockReturnValueOnce(
      load.promise,
    );
    const edit = logic.beginUserProfileEdit(PROFILE_USER);
    expect(logic.state).toMatchObject({
      editDisplayName: "Ada",
      editBio: "Writer",
      editMemexHandle: "adalovelace",
      editTwitterHandle: "ada_x",
      savedEditOtherSocialLinkCount: 1,
      profileEditLoadState: "running",
    });
    expect(logic.state.editSocialLinks).toMatchObject({
      website: "https://ada.example",
      other: ["https://other.example"],
    });
    expect(logic.hasUnsavedProfileEdits()).toBe(false);
    load.resolve(PUBLIC_PROFILE);
    await edit;
    expect(globalLogic.cachePublicUserProfile).toHaveBeenCalledWith(
      PUBLIC_PROFILE,
    );
    expect(logic.state).toMatchObject({
      editDisplayName: "Ada Public",
      editBio: "Public bio",
      savedEditOtherSocialLinkCount: 0,
      profileEditLoadState: "success",
    });
    expect(logic.state.editSocialLinks.other).toEqual([""]);
    expect(logic.state.editSocialLinks.website).toBe("https://public.example");
  });

  it("keeps a typed edit when the public profile arrives later", async () => {
    const { logic, bgModules } = createSettingsLogic();
    await logic.initialize();
    const load = Promise.withResolvers<typeof PUBLIC_PROFILE>();
    bgModules.userProfile.fetchCurrentPublicProfile.mockReturnValueOnce(
      load.promise,
    );
    const edit = logic.beginUserProfileEdit(PROFILE_USER);
    logic.setEditBio("Typed");
    load.resolve(PUBLIC_PROFILE);
    await edit;
    expect(logic.state.editBio).toBe("Typed");
    expect(logic.hasUnsavedProfileEdits()).toBe(true);
    logic.discardUserProfileEdits();
    expect(logic.state.editBio).toBe("Writer");
    expect(logic.hasUnsavedProfileEdits()).toBe(false);
  });

  it("reports a failed public profile load and ignores an old load", async () => {
    const { logic, bgModules } = createSettingsLogic();
    await logic.initialize();
    const oldLoad = Promise.withResolvers<null>();
    bgModules.userProfile.fetchCurrentPublicProfile
      .mockReturnValueOnce(oldLoad.promise)
      .mockRejectedValueOnce(new Error("load failed"));
    const first = logic.beginUserProfileEdit(PROFILE_USER);
    await logic.beginUserProfileEdit(null);
    expect(logic.state.profileEditLoadState).toBe("error");
    expect(logic.state.profileEditLoadError).toBe("load failed");
    expect(bgModules.errorHandling.events.emitDetached).toHaveBeenCalledWith(
      expect.objectContaining({
        options: {
          context: "settings:load-public-profile-for-editing",
          errorClass: "yellow",
        },
      }),
    );
    oldLoad.reject(new Error("old failure"));
    await first;
    expect(logic.state.profileEditLoadError).toBe("load failed");
    expect(logic.state.editDisplayName).toBe("");
  });

  it("ignores a public profile from an older edit start", async () => {
    const { logic, bgModules, globalLogic } = createSettingsLogic();
    await logic.initialize();
    const oldLoad = Promise.withResolvers<typeof PUBLIC_PROFILE>();
    bgModules.userProfile.fetchCurrentPublicProfile
      .mockReturnValueOnce(oldLoad.promise)
      .mockResolvedValueOnce(null);
    const first = logic.beginUserProfileEdit(PROFILE_USER);
    await logic.beginUserProfileEdit(PROFILE_USER);
    oldLoad.resolve(PUBLIC_PROFILE);
    await first;
    expect(logic.state.editDisplayName).toBe("Ada");
    expect(globalLogic.cachePublicUserProfile).not.toHaveBeenCalled();
  });

  it("edits the profile fields and the social links", async () => {
    const { logic } = createSettingsLogic();
    await logic.initialize();
    await logic.beginUserProfileEdit(PROFILE_USER);
    logic.setEditDisplayName("New");
    logic.setEditMemexHandle("new");
    expect(logic.state.memexHandleValidation).toEqual({
      isValid: false,
      message: "Checking availability...",
      issueKind: null,
      availabilityState: "running",
    });
    logic.setMemexHandleValidation({
      isValid: true,
      message: null,
      issueKind: null,
      availabilityState: "success",
    });
    logic.setEditSocialLink("reddit", "r/ada");
    logic.addEditOtherSocialLink();
    logic.setEditOtherSocialLink(1, "https/two");
    logic.removeEditOtherSocialLink(0);
    expect(logic.state.editSocialLinks).toMatchObject({
      reddit: "r/ada",
      other: ["https/two"],
    });
    expect(logic.state.savedEditOtherSocialLinkCount).toBe(0);
    logic.removeEditOtherSocialLink(0);
    expect(logic.state.savedEditOtherSocialLinkCount).toBe(0);
    expect(logic.state.profileEditError).toBeNull();
  });
});

describe("SettingsLogic profile save", () => {
  it("saves the profile and updates the current user", async () => {
    const { logic, bgModules, globalLogic } = createSettingsLogic();
    await logic.initialize();
    await logic.beginUserProfileEdit(PROFILE_USER);
    logic.setEditBio("New bio");
    logic.setEditMemexHandle("newhandle");
    await expect(logic.saveUserProfile()).resolves.toBe(true);
    expect(
      bgModules.userProfile.checkMemexHandleAvailability,
    ).toHaveBeenCalledWith({ handle: "newhandle", currentUserId: "user-1" });
    expect(bgModules.userProfile.updateUserProfile).toHaveBeenCalledWith({
      displayName: "Ada",
      bio: "New bio",
      memexHandle: "newhandle",
      socialLinks: logic.state.editSocialLinks,
    });
    expect(globalLogic.setCurrentUser).toHaveBeenCalledWith(savedUser());
    expect(globalLogic.cachePublicUserProfile).toHaveBeenCalled();
    expect(logic.hasUnsavedProfileEdits()).toBe(false);
    expect(logic.state.updateUserProfileState).toBe("success");
    expect(logic.state.showSavedMessage).toBe(true);
  });

  it("reloads the user when the save returns none", async () => {
    const { logic, bgModules, globalLogic } = createSettingsLogic();
    bgModules.userProfile.updateUserProfile.mockResolvedValueOnce({
      user: null,
    } as never);
    await logic.initialize();
    await logic.beginUserProfileEdit(PROFILE_USER);
    await expect(logic.saveUserProfile()).resolves.toBe(true);
    expect(
      bgModules.userProfile.checkMemexHandleAvailability,
    ).not.toHaveBeenCalled();
    expect(globalLogic.getCurrentUser).toHaveBeenCalled();
    expect(globalLogic.clearPublicUserProfileCache).toHaveBeenCalledWith(
      "user-1",
    );
  });

  it("refuses a save without a required name or with a taken handle", async () => {
    const { logic, bgModules } = createSettingsLogic();
    await logic.initialize();
    await logic.beginUserProfileEdit({ ...PROFILE_USER, name: "" });
    await expect(
      logic.saveUserProfile({
        requireDisplayName: true,
        requireDisplayNameError: "Name needed",
      }),
    ).resolves.toBe(false);
    expect(logic.state.profileEditError).toBe("Name needed");
    expect(logic.state.updateUserProfileState).toBe("error");

    logic.setEditMemexHandle("takenhandle");
    bgModules.userProfile.checkMemexHandleAvailability.mockResolvedValueOnce(
      false,
    );
    await expect(logic.saveUserProfile()).resolves.toBe(false);
    expect(logic.state.profileEditError).toBe("This handle is already taken.");
    bgModules.userProfile.checkMemexHandleAvailability.mockRejectedValueOnce(
      new Error("offline"),
    );
    await expect(logic.saveUserProfile()).resolves.toBe(false);
    expect(logic.state.profileEditError).toBe(
      "Could not verify handle availability.",
    );
    logic.setEditMemexHandle("ab");
    expect(logic.getMemexHandleEditError()).toEqual(expect.any(String));
    expect(bgModules.userProfile.updateUserProfile).not.toHaveBeenCalled();
  });

  it("uploads an optimized avatar and banner and refreshes their images", async () => {
    const { logic, bgModules, userProfileImageService, runtimeConfig } =
      createSettingsLogic();
    await logic.initialize();
    const file = new File(["image"], "photo.png", { type: "image/png" });
    await logic.uploadUserAvatarFile(file);
    expect(userProfileImageService.convertImage).toHaveBeenCalledWith({
      file,
      maxDimension: 500,
      outputName: "avatar.webp",
      imageLabel: "Avatar",
      mimeType: "image/webp",
    });
    expect(bgModules.userProfile.uploadUserAvatar).toHaveBeenCalledWith({
      bytesBase64: "base64:avatar.webp",
      mimeType: "image/webp",
    });
    expect(bgModules.imageSupport.invalidateImage).toHaveBeenCalledWith(
      getMemexUserAvatarUrl("user-1", runtimeConfig),
    );
    expect(logic.state.avatarRefreshKey).toBe(1);
    await logic.uploadUserBannerFile(file);
    expect(bgModules.userProfile.uploadUserBanner).toHaveBeenCalledWith({
      bytesBase64: "base64:banner.webp",
      mimeType: "image/webp",
    });
    expect(bgModules.imageSupport.invalidateImage).toHaveBeenLastCalledWith(
      getMemexUserBannerUrl("user-1", runtimeConfig),
    );
    expect(logic.state.bannerRefreshKey).toBe(1);
    expect(logic.state.uploadUserBannerState).toBe("success");
  });

  it("uploads the original image when optimization fails and refuses a large one", async () => {
    const { logic, bgModules, userProfileImageService } = createSettingsLogic();
    await logic.initialize();
    userProfileImageService.convertImage.mockRejectedValue(
      new Error("no canvas"),
    );
    const small = new File(["small"], "small.png", { type: "image/png" });
    await logic.uploadUserAvatarFile(small);
    expect(bgModules.userProfile.uploadUserAvatar).toHaveBeenCalledWith({
      bytesBase64: "base64:small.png",
      mimeType: "image/png",
    });
    const large = new File([new Uint8Array(2 * 1024 * 1024 + 1)], "big.png");
    await logic.uploadUserBannerFile(large);
    expect(logic.state.profileEditError).toBe(
      "Could not optimize banner picture. Choose an image under 2mb.",
    );
    expect(logic.state.uploadUserBannerState).toBe("error");
    bgModules.userProfile.uploadUserAvatar.mockRejectedValueOnce("offline");
    await logic.uploadUserAvatarFile(small);
    expect(logic.state.profileEditError).toBe(
      "Failed to upload profile picture",
    );
  });
});

describe("SettingsLogic X profile", () => {
  it("syncs the profile with the current X token", async () => {
    const { logic, bgModules, globalLogic, runtimeConfig } =
      createSettingsLogic();
    bgModules.auth.refreshIdToken.mockResolvedValue({
      accessToken: "access-token",
      providerToken: "x-token",
    });
    bgModules.userProfile.syncXProfile.mockResolvedValueOnce({
      profile: {
        bio: "X bio",
        twitterHandle: "xhandle",
        profileImageUrl: "https://x.example/a.png",
      },
      user: savedUser({ twitterProfile: { displayName: " X Name " } }),
    });
    await logic.initialize();
    await logic.beginUserProfileEdit(PROFILE_USER);
    await logic.fetchProfileFromX();
    expect(bgModules.userProfile.syncXProfile).toHaveBeenCalledWith({
      expectedUserId: "user-1",
      providerToken: "x-token",
    });
    expect(logic.state).toMatchObject({
      editDisplayName: "X Name",
      editBio: "X bio",
      editTwitterHandle: "xhandle",
      avatarRefreshKey: 1,
      fetchXProfileState: "success",
    });
    expect(logic.state.profileEditSnapshot).toMatchObject({
      displayName: "X Name",
      bio: "X bio",
      twitterHandle: "xhandle",
    });
    expect(bgModules.imageSupport.invalidateImage).toHaveBeenCalledWith(
      getMemexUserAvatarUrl("user-1", runtimeConfig),
    );
    expect(globalLogic.setCurrentUser).toHaveBeenCalled();
  });

  it.each([
    ["error code", { errorCode: "X_PROFILE_NOT_LINKED", message: "Failed" }],
    ["text", { message: "Missing linked X profile metadata" }],
  ])("links X in a popup after a missing-profile %s", async (_, answer) => {
    const link = installLinkWindow();
    const { logic, bgModules } = createSettingsLogic();
    bgModules.userProfile.syncXProfile
      .mockRejectedValueOnce(Object.assign(new Error(), answer))
      .mockResolvedValueOnce({
        profile: { bio: null, twitterHandle: null },
        user: null,
      });
    await logic.initialize();
    const fetch = logic.fetchProfileFromX();
    await vi.waitFor(() => expect(link.open).toHaveBeenCalled());
    expect(link.open.mock.calls[0]).toEqual([
      expect.any(String),
      "memex-auth",
      "popup,width=520,height=720",
    ]);
    link.sendMessage({ type: "OTHER", session: {} });
    expect(link.listenerCount("message")).toBe(1);
    link.sendMessage({
      type: "MEMEX_AUTH_TOKEN",
      session: LINKED_SESSION,
    });
    await fetch;
    expect(bgModules.auth.loginWithToken).toHaveBeenCalledWith(LINKED_SESSION);
    expect(bgModules.userProfile.syncXProfile).toHaveBeenLastCalledWith({
      expectedUserId: "user-1",
      providerToken: "linked-token",
    });
    expect(link.popup.close).toHaveBeenCalled();
    expect(link.listenerCount("message")).toBe(0);
    expect(link.hasTimer()).toBe(false);
    expect(logic.state.editBio).toBe("");
  });

  it("reads the provider token that the relay page left in the popup", async () => {
    const link = installLinkWindow();
    const { logic, bgModules, uiCapabilities } = createSettingsLogic();
    bgModules.userProfile.syncXProfile.mockRejectedValueOnce(
      new Error("Missing linked X profile metadata"),
    );
    await logic.initialize();
    const fetch = logic.fetchProfileFromX();
    await vi.waitFor(() => expect(link.open).toHaveBeenCalled());
    const start = new URL(link.open.mock.calls[0][0]);
    const requestId = [...start.searchParams.values()][0];
    link.popup.location.href = `${start.origin}/auth?requestId=${requestId}`;
    link.tick();
    await fetch;
    expect(uiCapabilities.auth.loadRelayProviderTokens).toHaveBeenCalledTimes(
      1,
    );
    expect(bgModules.userProfile.syncXProfile).toHaveBeenLastCalledWith({
      expectedUserId: "user-1",
      providerToken: "relay-token",
    });
  });

  it("reports a closed link popup and a disabled link", async () => {
    const link = installLinkWindow();
    const { logic, bgModules } = createSettingsLogic();
    bgModules.userProfile.syncXProfile.mockRejectedValueOnce(
      new Error("Missing linked X profile metadata"),
    );
    await logic.initialize();
    const fetch = logic.fetchProfileFromX();
    await vi.waitFor(() => expect(link.open).toHaveBeenCalled());
    link.tick();
    expect(link.hasTimer()).toBe(true);
    link.popup.closed = true;
    link.tick();
    await fetch;
    expect(logic.state.profileEditError).toBe(
      "X account linking window was closed",
    );
    expect(link.listenerCount("message")).toBe(0);

    bgModules.userProfile.syncXProfile.mockRejectedValueOnce(
      new Error("Manual linking is disabled"),
    );
    await logic.fetchProfileFromX();
    expect(logic.state.profileEditError).toBe(
      "X account linking is disabled on this Memex server. Enable manual account linking on the active server, then try again.",
    );
    bgModules.userProfile.syncXProfile.mockRejectedValueOnce("odd");
    await logic.fetchProfileFromX();
    expect(logic.state.profileEditError).toBe("Failed to fetch profile from X");
  });

  it("unlinks the X profile", async () => {
    const { logic, bgModules, globalLogic } = createSettingsLogic();
    await logic.initialize();
    await logic.beginUserProfileEdit(PROFILE_USER);
    await logic.unlinkProfileFromX();
    expect(bgModules.userProfile.unlinkXProfile).toHaveBeenCalled();
    expect(logic.state.editTwitterHandle).toBe("");
    expect(logic.state.profileEditSnapshot?.twitterHandle).toBe("");
    expect(globalLogic.getCurrentUser).toHaveBeenCalled();
    expect(globalLogic.clearPublicUserProfileCache).toHaveBeenCalledWith(
      "user-1",
    );
    bgModules.userProfile.unlinkXProfile.mockRejectedValueOnce(
      new Error("unlink failed"),
    );
    await logic.unlinkProfileFromX();
    expect(logic.state.profileEditError).toBe("unlink failed");
    expect(logic.state.unlinkXProfileState).toBe("error");
  });

  it("finishes a profile save after the page closed", async () => {
    const { logic, bgModules, globalLogic } = createSettingsLogic();
    await logic.initialize();
    await logic.beginUserProfileEdit(PROFILE_USER);
    logic.setEditMemexHandle("otherhandle");
    const availability = Promise.withResolvers<boolean>();
    bgModules.userProfile.checkMemexHandleAvailability.mockReturnValueOnce(
      availability.promise,
    );
    const save = logic.saveUserProfile();
    await settled();
    await logic.cleanup();
    availability.resolve(true);
    await save;
    expect(bgModules.userProfile.updateUserProfile).toHaveBeenCalled();
    expect(globalLogic.setCurrentUser).toHaveBeenCalled();
  });
});
