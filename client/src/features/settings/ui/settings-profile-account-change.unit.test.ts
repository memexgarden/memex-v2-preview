import { describe, expect, it } from "vitest";
import { DEFAULT_USER_PROFILE_SOCIAL_LINKS } from "@app/common/features/users/types";
import { createSettingsLogic, savedUser, settled } from "./test-settings-logic";

const PROFILE_USER = {
  id: "user-1",
  name: "Ada",
  bio: "Writer",
  memexHandle: "adalovelace",
  twitterHandle: "ada_x",
  socialLinks: DEFAULT_USER_PROFILE_SOCIAL_LINKS,
};

describe("SettingsLogic profile writes after another account signs in", () => {
  function setupAccounts() {
    const test = createSettingsLogic();
    return {
      ...test,
      /** `null` signs the user out. */
      switchTo: (id: string | null) => {
        test.globalLogic.state.user = id ? { id } : null;
      },
    };
  }

  function expectNoUserChange({
    globalLogic,
    logic,
  }: ReturnType<typeof setupAccounts>) {
    expect(globalLogic.setCurrentUser).not.toHaveBeenCalled();
    expect(globalLogic.getCurrentUser).not.toHaveBeenCalled();
    expect(globalLogic.cachePublicUserProfile).not.toHaveBeenCalled();
    expect(logic.state.showSavedMessage).toBe(false);
  }

  it.each([null, "user-2"])(
    "does not set the saved user again when the current user is %s",
    async (nextUserId) => {
      const test = setupAccounts();
      const { logic, bgModules } = test;
      const write = Promise.withResolvers<{ user: never }>();
      bgModules.userProfile.updateUserProfile.mockReturnValueOnce(
        write.promise,
      );
      await logic.initialize();
      await logic.beginUserProfileEdit(PROFILE_USER);
      const save = logic.saveUserProfile();
      await settled();

      test.switchTo(nextUserId);
      write.resolve({ user: savedUser() as never });
      await expect(save).resolves.toBe(true);

      expectNoUserChange(test);
    },
  );

  it("does not save the edit of one account for the next account", async () => {
    const test = setupAccounts();
    const { logic, bgModules } = test;
    const availability = Promise.withResolvers<boolean>();
    bgModules.userProfile.checkMemexHandleAvailability.mockReturnValueOnce(
      availability.promise,
    );
    await logic.initialize();
    await logic.beginUserProfileEdit(PROFILE_USER);
    logic.setEditMemexHandle("newhandle");
    const save = logic.saveUserProfile();

    test.switchTo("user-2");
    availability.resolve(true);
    await expect(save).resolves.toBe(false);

    expect(bgModules.userProfile.updateUserProfile).not.toHaveBeenCalled();
    expect(logic.state.profileEditError).toBe(
      "The account changed before the save.",
    );
  });

  it("does not upload the picture of one account for the next account", async () => {
    const test = setupAccounts();
    const { logic, bgModules, userProfileImageService } = test;
    const conversion = Promise.withResolvers<File>();
    userProfileImageService.convertImage.mockReturnValue(conversion.promise);
    await logic.initialize();
    const file = new File(["image"], "photo.png", { type: "image/png" });
    const uploads = [
      logic.uploadUserAvatarFile(file),
      logic.uploadUserBannerFile(file),
    ];

    test.switchTo("user-2");
    conversion.resolve(file);
    await Promise.all(uploads);

    expect(bgModules.userProfile.uploadUserAvatar).not.toHaveBeenCalled();
    expect(bgModules.userProfile.uploadUserBanner).not.toHaveBeenCalled();
  });

  it("does not show the X profile of one account to the next account", async () => {
    const test = setupAccounts();
    const { logic, bgModules } = test;
    const sync = Promise.withResolvers<unknown>();
    const unlink = Promise.withResolvers<{ user: null }>();
    bgModules.userProfile.syncXProfile.mockReturnValueOnce(sync.promise);
    bgModules.userProfile.unlinkXProfile.mockReturnValueOnce(unlink.promise);
    await logic.initialize();
    const writes = [logic.fetchProfileFromX(), logic.unlinkProfileFromX()];
    await settled();

    test.switchTo("user-2");
    sync.resolve({
      profile: { bio: "X bio", twitterHandle: "xhandle" },
      user: savedUser(),
    });
    unlink.resolve({ user: null });
    await Promise.all(writes);

    expectNoUserChange(test);
    expect(logic.state.editBio).toBe("");
  });

  it("does not sync the X profile of one account for the next account", async () => {
    const test = setupAccounts();
    const { logic, bgModules } = test;
    await logic.initialize();
    const token = Promise.withResolvers<{ providerToken: string }>();
    bgModules.auth.refreshIdToken.mockReturnValueOnce(token.promise);
    const fetch = logic.fetchProfileFromX();

    test.switchTo("user-2");
    token.resolve({ providerToken: "x-token" });
    await fetch;

    expect(bgModules.userProfile.syncXProfile).not.toHaveBeenCalled();
  });
});
