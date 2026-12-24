import { Effect } from "effect";
import { expect, it } from "vitest";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { setupLogicTest } from "@/features/core/tests/full-application";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { SettingsLogic } from "./logic";

/** The settings of the first of two accounts. Only the server functions are doubles. */
async function openProfile() {
  const app = await setupSharedReadApp();
  const { globalLogic, bgModules, cloud } = app;
  const conversion = Promise.withResolvers<File>();
  const { logic } = await setupLogicTest(
    {},
    () =>
      new SettingsLogic({
        services: app.uiServices,
        bgModules,
        globalLogic,
        storage: {} as never,
        initialInputs: {
          events: globalLogic.events,
          uiCapabilities: createAppUICapabilities(),
          userProfileImageService: {
            convertImage: () => conversion.promise,
            readFileAsBase64: async () => "aW1hZ2U=",
          },
        },
      }),
  );
  await logic.beginUserProfileEdit({
    ...globalLogic.state.user!,
    name: "Ada",
    memexHandle: "adalovelace",
  });
  return {
    ...app,
    logic,
    conversion,
    hold: (name: string) => holdCloudCalls<object>(cloud, name),
    signInSecond: async () => {
      await app.switchTo(app.second);
      globalLogic.acceptAuthenticatedUser(app.secondUser);
    },
    expectSecondUserUnchanged: () => {
      expect(globalLogic.state.user).toMatchObject({
        id: app.secondUser.id,
        name: app.secondUser.name,
      });
      expect(logic.state.showSavedMessage).toBe(false);
    },
  };
}

it("does not show the saved profile of one account to the next account", async () => {
  const page = await openProfile();
  const updates = page.hold("update-user-profile");
  const save = page.logic.saveUserProfile();
  const { reply } = await updates.next();

  await page.signInSecond();
  reply.resolve({});
  await expect(save).resolves.toBe(false);

  page.expectSecondUserUnchanged();
}, 30000);

it("does not save the edit of one account for the next account", async () => {
  const page = await openProfile();
  const updates = page.hold("update-user-profile");
  const isHandleAvailable = page.storage.user.isMemexHandleAvailable;
  const reached = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  page.storage.user.isMemexHandleAvailable = async (params) => {
    reached.resolve();
    await release.promise;
    return isHandleAvailable.call(page.storage.user, params);
  };
  page.logic.setEditMemexHandle("newhandle");
  const save = page.logic.saveUserProfile();
  await reached.promise;

  await page.signInSecond();
  release.resolve();
  await expect(save).resolves.toBe(false);

  expect(updates.calls).toEqual([]);
  expect(page.logic.state.profileEditError).toBe(
    "The account changed before the save.",
  );
  page.expectSecondUserUnchanged();
}, 30000);

it("does not upload the picture of one account for the next account", async () => {
  const page = await openProfile();
  const avatars = page.hold("upload-user-avatar");
  const banners = page.hold("upload-user-banner");
  const file = new File(["image"], "photo.png", { type: "image/png" });
  const uploads = [
    page.logic.uploadUserAvatarFile(file),
    page.logic.uploadUserBannerFile(file),
  ];

  await page.signInSecond();
  page.conversion.resolve(file);
  await Promise.all(uploads);

  expect(avatars.calls).toEqual([]);
  expect(banners.calls).toEqual([]);
}, 30000);

it("does not show the X profile of one account to the next account", async () => {
  const page = await openProfile();
  const syncs = page.hold("sync-x-profile");
  const fetched = page.logic.fetchProfileFromX();
  const { reply } = await syncs.next();

  await page.signInSecond();
  reply.resolve({ profile: { bio: "X bio", twitterHandle: "xhandle" } });
  await fetched;

  page.expectSecondUserUnchanged();
  expect(page.logic.state).toMatchObject({
    editBio: "",
    editTwitterHandle: "",
  });
}, 30000);

it("does not sync the X profile of one account for the next account", async () => {
  const page = await openProfile();
  const syncs = page.hold("sync-x-profile");
  const token = Promise.withResolvers<void>();
  const { refreshIdToken } = page.services.auth;
  const reached = Promise.withResolvers<void>();
  page.services.auth.refreshIdToken = async () => {
    reached.resolve();
    await token.promise;
    return { ...(await refreshIdToken()), providerToken: "x-token" };
  };
  const fetched = page.logic.fetchProfileFromX();
  await reached.promise;

  await page.signInSecond();
  token.resolve();
  await fetched;

  expect(syncs.calls).toEqual([]);
}, 30000);

it("does not start a queued X sync or picture upload for the next account", async () => {
  const page = await openProfile();
  const syncs = page.hold("sync-x-profile");
  const avatars = page.hold("upload-user-avatar");
  const file = new File(["image"], "photo.png", { type: "image/png" });
  const fetches = [
    page.logic.fetchProfileFromX(),
    page.logic.fetchProfileFromX(),
  ];
  const uploads = [
    page.logic.uploadUserAvatarFile(file),
    page.logic.uploadUserAvatarFile(file),
  ];
  const { reply } = await syncs.next();

  await page.signInSecond();
  page.conversion.resolve(file);
  reply.resolve({ profile: { bio: null, twitterHandle: null } });
  await Promise.all([...fetches, ...uploads]);

  expect(syncs.calls).toHaveLength(1);
  expect(avatars.calls).toEqual([]);
}, 30000);

it("replaces the X data, the AI choice and the open edit with those of the next account", async () => {
  const page = await openProfile();
  const { cloud, services, logic } = page;
  let answers = Promise.resolve("first");
  cloud.setMockResponse("manage-x-sync", async () => ({
    status: { owner: await answers },
    estimate: { owner: await answers },
  }));
  cloud.setMockResponse("manage-x-developer-credentials", async () => ({
    credential: { owner: await answers },
  }));
  services.aiRuntime!.getTaskPreferenceEffect = () =>
    Effect.promise(async () => ({ owner: await answers }) as never);
  const shown = () => ({
    sync: logic.state.xSyncStatus,
    estimate: logic.state.xSyncEstimate,
    credentials: logic.state.xDeveloperCredentialStatus,
    choice: logic.state.aiRuntimePreferences.chat,
    name: logic.state.editDisplayName,
  });
  const dataOf = (owner: string) => ({
    sync: { owner },
    estimate: { owner },
    credentials: { owner },
    choice: { owner },
  });
  logic.setEditDisplayName("Draft of the first user");
  await Promise.all([
    logic.loadXSyncImportEstimate(),
    logic.refreshXDeveloperCredentialStatus(),
    logic.refreshAiRuntimeSettings(),
  ]);
  expect(shown()).toEqual({
    ...dataOf("first"),
    name: "Draft of the first user",
  });

  const next = Promise.withResolvers<string>();
  answers = next.promise;
  await page.signInSecond();
  expect(shown()).toEqual({
    sync: null,
    estimate: null,
    credentials: null,
    choice: undefined,
    name: page.secondUser.name,
  });

  next.resolve("second");
  await expect.poll(shown).toMatchObject(dataOf("second"));
}, 30000);
