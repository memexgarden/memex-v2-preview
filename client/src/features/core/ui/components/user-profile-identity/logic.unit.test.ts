import { Effect } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { UserProfileIdentityLogic } from "./logic";

const PROFILE_TABLE = "user_public_profiles";

/** The profile card of the first account. The profiles come from the test database. */
async function openCard() {
  const app = await setupSharedReadApp();
  const { cloud, globalLogic, storage } = app;
  const server = { isOffline: false };
  cloud.setMockResponse(
    "get-user-profiles-by-ids",
    async ({ userIds }: { userIds: string[] }) => {
      if (server.isOffline) throw new Error("offline");
      const profiles = await Effect.runPromise(
        storage.user.getPublicUserProfilesByIds(userIds),
      );
      return {
        profilesByUserId: Object.fromEntries(
          profiles.map((profile) => [profile.userId, profile]),
        ),
      };
    },
  );
  const inputs = {
    userId: app.first.user.id,
    enablePopup: true,
    cachedProfile: null,
    requestProfile: globalLogic.loadPublicUserProfileById,
  };
  const logic = new UserProfileIdentityLogic({
    bgModules: app.bgModules,
    initialInputs: inputs,
  });
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  return {
    app,
    logic,
    server,
    showUser: (userId: string) => logic.receiveInputs({ ...inputs, userId }),
    storedProfile: async (userId: string) => {
      const { rows } = await app.sql.query<{ name: string }>(
        "select display_name as name from public.user_public_profiles where user_id = $1",
        [userId],
      );
      return { userId, name: rows[0].name };
    },
    reports: () =>
      app.capturedErrors.filter(
        (event) =>
          event.type === "captureError" &&
          event.options?.context === "user-profile-identity:load-profile",
      ),
  };
}

it("shows the profile of the person that the card shows now", async () => {
  const { app, logic, showUser, storedProfile, reports } = await openCard();
  const secondId = app.second.user.id;
  const firstRead = app.holdNext(PROFILE_TABLE);
  const firstLoad = logic.open();
  await firstRead.reached;

  showUser(secondId);
  await firstLoad;
  await logic.open();
  firstRead.fail(new Error("offline"));
  await new Promise((resolve) => setTimeout(resolve, 20));

  expect(logic.state).toMatchObject({
    loadProfileState: "success",
    loadProfileError: null,
    loadedProfileUserId: secondId,
    loadedProfile: await storedProfile(secondId),
  });
  expect(reports()).toEqual([]);
}, 30_000);

it("reports a failed profile once and asks again when the card opens again", async () => {
  const { app, logic, server, storedProfile, reports } = await openCard();
  server.isOffline = true;
  await logic.open();
  expect(logic.state).toMatchObject({
    loadProfileState: "error",
    loadedProfile: null,
  });
  expect(logic.state.loadProfileError).toContain("offline");
  expect(reports()).toHaveLength(1);

  server.isOffline = false;
  await logic.open();
  expect(logic.state).toMatchObject({
    loadProfileState: "success",
    loadProfileError: null,
    loadedProfile: await storedProfile(app.first.user.id),
  });
  expect(reports()).toHaveLength(1);
}, 30_000);
