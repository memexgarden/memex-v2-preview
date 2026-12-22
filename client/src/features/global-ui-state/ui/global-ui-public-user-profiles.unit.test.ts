// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { PublicUserProfile } from "@app/common/features/users/cloud-functions/types";
import {
  buildTestUser,
  setupGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";

function buildProfile(
  userId: string,
  overrides: Partial<PublicUserProfile> = {},
): PublicUserProfile {
  return {
    userId,
    name: `Name ${userId}`,
    bio: null,
    socials: {
      memex: null,
      x_com: null,
      website: null,
      facebook: null,
      reddit: null,
      tiktok: null,
      instagram: null,
      substack: null,
      other: [],
    },
    ...overrides,
  };
}

describe("global UI public user profiles", () => {
  it("caches profiles by trimmed user id with a default color and skips empty ids", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();

    globalLogic.cachePublicUserProfiles([
      buildProfile(" user-a "),
      buildProfile("user-b", { color: "#123456" }),
      buildProfile("   "),
    ]);

    const profiles = globalLogic.state.publicUserProfilesById;
    expect(Object.keys(profiles).sort()).toEqual(["user-a", "user-b"]);
    expect(profiles["user-a"].color).toEqual(expect.any(String));
    expect(profiles["user-b"].color).toBe("#123456");

    globalLogic.cachePublicUserProfile(buildProfile("user-c"));
    expect(globalLogic.state.publicUserProfilesById["user-c"]).toMatchObject({
      name: "Name user-c",
    });
  });

  it("keeps the cache object when the same profiles are cached again", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    globalLogic.cachePublicUserProfile(buildProfile("user-a"));
    const before = globalLogic.state.publicUserProfilesById;

    globalLogic.cachePublicUserProfile(buildProfile("user-a"));

    expect(globalLogic.state.publicUserProfilesById).toBe(before);
  });

  it("clears one profile or the whole cache", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    globalLogic.cachePublicUserProfiles([
      buildProfile("user-a"),
      buildProfile("user-b"),
    ]);

    globalLogic.clearPublicUserProfileCache(" user-a ");
    expect(Object.keys(globalLogic.state.publicUserProfilesById)).toEqual([
      "user-b",
    ]);

    globalLogic.clearPublicUserProfileCache();
    expect(globalLogic.state.publicUserProfilesById).toEqual({});
  });

  it("loads missing profiles once for concurrent requests and serves later ones from the cache", async () => {
    const requests: string[][] = [];
    const { globalLogic } = await setupGlobalUILogicTest({
      remote: {
        pageInteractions: {
          getUserProfilesByIds: async (request: { userIds: string[] }) => {
            requests.push(request.userIds);
            return {
              profilesByUserId: Object.fromEntries(
                request.userIds.map((id) => [id, buildProfile(id)]),
              ),
            };
          },
        },
      },
    });

    const [first, second] = await Promise.all([
      globalLogic.loadPublicUserProfileById("user-a"),
      globalLogic.loadPublicUserProfileById(" user-a "),
      globalLogic.loadPublicUserProfilesByIds(["user-a", "user-b", "user-b"]),
    ]);

    expect(first).toMatchObject({ userId: "user-a" });
    expect(second).toMatchObject({ userId: "user-a" });
    expect(requests).toEqual([["user-a"], ["user-b"]]);
    expect(
      Object.keys(globalLogic.state.publicUserProfilesById).sort(),
    ).toEqual(["user-a", "user-b"]);

    await globalLogic.loadPublicUserProfilesByIds(["user-a", "user-b"]);
    await expect(
      globalLogic.loadPublicUserProfileById("  "),
    ).resolves.toBeNull();
    expect(requests).toHaveLength(2);
  });

  it("hydrates the current user from the public profile and does not fetch it twice", async () => {
    let fetchCount = 0;
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser({ id: "user-1", name: "Old name" }),
      remote: {
        userProfile: {
          fetchCurrentPublicProfile: async () => {
            fetchCount += 1;
            return buildProfile("user-1", {
              name: "New name",
              bio: "A short bio",
            });
          },
        },
      },
    });

    await expect(
      globalLogic.hydrateCurrentUserPublicProfile(),
    ).resolves.toMatchObject({ name: "New name" });

    expect(globalLogic.state.user).toMatchObject({
      name: "New name",
      bio: "A short bio",
    });
    expect(globalLogic.state.currentUserPublicProfileLoadState).toBe("success");
    expect(globalLogic.state.publicUserProfilesById["user-1"]).toMatchObject({
      bio: "A short bio",
    });

    await globalLogic.hydrateCurrentUserPublicProfile();
    expect(fetchCount).toBe(1);
    await globalLogic.hydrateCurrentUserPublicProfile({ force: true });
    expect(fetchCount).toBe(2);
  });

  it("reports an error state when the current profile cannot be fetched", async () => {
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser({ id: "user-1" }),
      remote: {
        userProfile: {
          fetchCurrentPublicProfile: async () => {
            throw new Error("Profile service is down");
          },
        },
      },
    });

    await expect(
      globalLogic.hydrateCurrentUserPublicProfile(),
    ).resolves.toBeNull();

    expect(globalLogic.state.currentUserPublicProfileLoadState).toBe("error");
    expect(globalLogic.state.currentUserPublicProfileLoadError).toBe(
      "Profile service is down",
    );
  });
});
