import { afterEach, describe, expect, it, vi } from "vitest";
import { Effect } from "effect";

import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import {
  createUsersDatabase,
  operationOf,
  type DatabaseAnswer,
  type DatabaseCall,
} from "./test-users-database";

const USER_ID = "user-1";
const USER_ROW = {
  id: USER_ID,
  email: "ada@example.com",
  picture: "ada.png",
  featurebase_signed_up: true,
  beta_channel: null,
  is_admin: true,
  twitter_user_id: "private-x",
  likely_time_zone: 5,
  signup_ip_address: "10.0.0.1",
  settings: { aiChat: { openRouterApiKey: "secret-key-value" } },
  entitlements: {
    status: "pristine",
    usageBalancePaygMicros: 7,
    usageBalanceSubscriptionMicros: "9",
    lemonsqueezyId: 4,
    selfHostPreorderedAt: 0,
    createdAt: 1,
    updatedAt: 2,
  },
  onboarding_path: { step: "one" },
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-02T00:00:00.000Z",
};
const PUBLIC_ROW = {
  user_id: USER_ID,
  display_name: "Ada",
  bio: null,
  memex_handle: "ada",
  metadata: { x_com: { handle: "ada_x", user_id: "public-x" } },
};
const ENTITLEMENT = {
  status: "pristine",
  usageBalancePaygMicros: 7,
  usageBalanceSubscriptionMicros: 9,
  createdAt: 1,
  updatedAt: 2,
  lemonsqueezyId: undefined,
};

const setup = (
  answer: (call: DatabaseCall) => DatabaseAnswer | undefined,
  options?: { hasRpc?: boolean },
) => {
  const database = createUsersDatabase(answer, options);
  return {
    ...database,
    users: new UsersStorage({ storage: database.storage }),
  };
};

const rows = ({ target }: DatabaseCall): DatabaseAnswer => ({
  data: target === "user_profiles" ? USER_ROW : PUBLIC_ROW,
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("UsersStorage user reads", () => {
  it("maps the private row, without the public values and the secret key", async () => {
    const { users, calls } = setup(rows);

    const user = await users.getUser(USER_ID);

    expect(calls.map(operationOf)).toEqual(["select user_profiles"]);
    expect(user).toMatchObject({
      id: USER_ID,
      email: "ada@example.com",
      name: null,
      memexHandle: null,
      twitterUserId: "private-x",
      featurebaseJwtToken: "",
      featurebaseSignedUp: true,
      betaChannel: false,
      isAdmin: true,
      isTwitterBotPlaceholder: false,
      likelyTimeZone: null,
      signupIpAddress: "10.0.0.1",
      onboardingPath: { step: "one" },
      entitlements: ENTITLEMENT,
      created_at: Date.parse(USER_ROW.created_at),
      updated_at: Date.parse(USER_ROW.updated_at),
    });
    expect(user!.bio).toBeUndefined();
    expect(JSON.stringify(user!.settings)).not.toContain("secret-key-value");
  });

  it("adds the public profile", async () => {
    const { users } = setup(rows);

    expect(await users.getUserWithPublicProfile(USER_ID)).toMatchObject({
      name: "Ada",
      bio: null,
      memexHandle: "ada",
      twitterHandle: "ada_x",
      twitterUserId: "public-x",
    });
  });

  it("reads a user once, until the cache is cleared", async () => {
    const { users, calls } = setup(rows);

    await Promise.all([users.getUser(USER_ID), users.getUser(USER_ID)]);
    await users.getUserSettings(USER_ID);
    expect(calls).toHaveLength(1);
    users.clearUserCache("other");
    await users.getUser(USER_ID);
    expect(calls).toHaveLength(1);
    users.clearUserCache(USER_ID);
    await users.getUser(USER_ID);
    expect(calls).toHaveLength(2);
    users.clearUserCache();
    await users.getUser(USER_ID);
    expect(calls).toHaveLength(3);
  });

  it("does not cache a missing user or a failed read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const answers: DatabaseAnswer[] = [
      { data: null },
      { error: { message: "Offline" } },
      { data: USER_ROW },
    ];
    const { users } = setup(() => answers.shift());

    expect(await users.getUser(USER_ID)).toBeNull();
    await expect(users.getUser(USER_ID)).rejects.toThrow(
      "Failed to get user: Offline",
    );
    expect(await users.getUser(USER_ID)).toMatchObject({ id: USER_ID });
  });

  it("finds X users by handle through the RPC, or through the metadata", async () => {
    const withRpc = setup((call) =>
      call.steps[0]![0] === "rpc"
        ? { data: [{ user_id: USER_ID }, { user_id: null }] }
        : rows(call),
    );
    expect(await withRpc.users.getUsersByTwitterHandle("@ada_x")).toHaveLength(
      1,
    );
    expect(withRpc.calls[0]).toEqual({
      target: "find_user_public_profile_ids_by_x_handle",
      steps: [["rpc", { p_handle: "ada_x", p_limit: 10 }]],
    });

    const withoutRpc = setup(
      (call) =>
        call.steps.some(([step]) => step === "ilike")
          ? {
              data: [
                PUBLIC_ROW,
                { user_id: "user-2", metadata: { x_com: { handle: "adalx" } } },
              ],
            }
          : rows(call),
      { hasRpc: false },
    );
    const found = await withoutRpc.users.getUsersByTwitterHandle("ada_x");
    expect(found.map(({ id }) => id)).toEqual([USER_ID]);
    expect(await withoutRpc.users.getUsersByTwitterHandle(" ")).toEqual([]);
  });

  it("returns public profiles in the requested order, each once", async () => {
    const { users, calls } = setup(() => ({
      data: [
        { ...PUBLIC_ROW, user_id: "b" },
        { ...PUBLIC_ROW, user_id: "a" },
      ],
    }));

    const profiles = await Effect.runPromise(
      users.getPublicUserProfilesByIds([" a ", "", "b", "a", "c"]),
    );

    expect(profiles.map(({ userId }) => userId)).toEqual(["a", "b"]);
    expect(profiles[0]).toMatchObject({
      name: "Ada",
      bio: null,
      socials: { memex: "ada", x_com: "ada_x", website: null },
    });
    expect(calls[0]!.steps[1]).toEqual(["in", "user_id", ["a", "b", "c"]]);
    expect(
      await Effect.runPromise(users.getPublicUserProfilesByIds([" "])),
    ).toEqual([]);
  });
});

describe("UsersStorage current user reads", () => {
  it("maps the page profile of the RPC", async () => {
    const { users } = setup(() => ({
      data: [
        {
          ...USER_ROW,
          user_id: USER_ID,
          onboarding_path: [],
          featurebase_jwt_token: "jwt",
        },
      ],
    }));

    const profile = await users.getPageUserProfile(USER_ID);

    expect(profile).toMatchObject({
      userId: USER_ID,
      updated_at: Date.parse(USER_ROW.updated_at),
      entitlements: ENTITLEMENT,
      featurebaseJwtToken: "jwt",
      featurebaseSignedUp: true,
      betaChannel: false,
      isAdmin: true,
    });
    expect(profile!.onboardingPath).toBeUndefined();
    expect(JSON.stringify(profile!.settings)).not.toContain("secret-key-value");
  });

  it("uses the user row for the page profile without RPC support", async () => {
    const { users } = setup(rows, { hasRpc: false });

    expect(await users.getPageUserProfile(USER_ID)).toMatchObject({
      userId: USER_ID,
      isAdmin: true,
      entitlements: ENTITLEMENT,
    });
  });

  it("returns no profile for an RPC row without a user", async () => {
    const { users } = setup(() => ({ data: [{ user_id: null }] }));

    expect(await users.getPageUserProfile(USER_ID)).toBeNull();
    expect(await users.getCurrentUserProfileVersion(USER_ID)).toBeNull();
    expect(await users.getCurrentUserMemexHandle(USER_ID)).toBeNull();
  });

  it.each([
    ["the RPC", true],
    ["the tables", false],
  ])("reads the profile version and the handle from %s", async (_, hasRpc) => {
    const row = {
      id: USER_ID,
      user_id: USER_ID,
      updated_at: USER_ROW.updated_at,
      beta_channel: true,
      memex_handle: "ada",
    };
    const answers: unknown[] = [
      row,
      { ...row, updated_at: null, beta_channel: null },
      row,
      { ...row, memex_handle: null },
    ];
    const { users, calls } = setup(
      () => {
        const data = answers.shift();
        return { data: hasRpc ? [data] : data };
      },
      { hasRpc },
    );

    expect(await users.getCurrentUserProfileVersion(USER_ID)).toEqual({
      userId: USER_ID,
      updated_at: Date.parse(USER_ROW.updated_at),
      betaChannel: true,
    });
    expect(await users.getCurrentUserProfileVersion(USER_ID)).toEqual({
      userId: USER_ID,
      updated_at: 0,
      betaChannel: false,
    });
    expect(await users.getCurrentUserMemexHandle(USER_ID)).toEqual({
      userId: USER_ID,
      memexHandle: "ada",
    });
    expect(await users.getCurrentUserMemexHandle(USER_ID)).toEqual({
      userId: USER_ID,
      memexHandle: null,
    });
    expect(calls.map(operationOf)).toEqual(
      hasRpc
        ? [
            "rpc memex_get_current_user_profile_version",
            "rpc memex_get_current_user_profile_version",
            "rpc memex_get_current_user_memex_handle",
            "rpc memex_get_current_user_memex_handle",
          ]
        : [
            "select user_profiles",
            "select user_profiles",
            "select user_public_profiles",
            "select user_public_profiles",
          ],
    );
  });

  it("throws a failed RPC read, but returns nothing for a failed table read", async () => {
    const error = { message: "Offline" };
    const { users } = setup(() => ({ error }));
    await expect(users.getCurrentUserProfileVersion(USER_ID)).rejects.toBe(
      error,
    );
    await expect(users.getCurrentUserMemexHandle(USER_ID)).rejects.toBe(error);

    const tables = setup(() => ({ error }), { hasRpc: false }).users;
    expect(await tables.getCurrentUserProfileVersion(USER_ID)).toBeNull();
    expect(await tables.getCurrentUserMemexHandle(USER_ID)).toBeNull();
  });

  it("checks a handle, and says when the database needs a migration", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const answers: DatabaseAnswer[] = [
      { data: true },
      { data: null },
      {
        error: {
          code: "PGRST202",
          message:
            "Could not find the function public.is_memex_handle_available",
        },
      },
      { error: new Error("Offline") },
    ];
    const { users, calls } = setup(() => answers.shift());

    expect(
      await users.isMemexHandleAvailable({
        handle: " ada ",
        currentUserId: USER_ID,
      }),
    ).toBe(true);
    expect(await users.isMemexHandleAvailable({ handle: "ada" })).toBe(false);
    expect(calls.map(({ steps }) => steps[0]![1])).toEqual([
      { p_handle: "ada", p_current_user_id: USER_ID },
      { p_handle: "ada", p_current_user_id: null },
    ]);
    await expect(
      users.isMemexHandleAvailable({ handle: "ada" }),
    ).rejects.toThrow("Apply the database migration");
    await expect(
      users.isMemexHandleAvailable({ handle: "ada" }),
    ).rejects.toThrow("Failed to check Memex handle availability: Offline");
    expect(await users.isMemexHandleAvailable({ handle: " " })).toBe(false);
    expect(calls).toHaveLength(4);
    expect(
      await setup(() => ({ data: true }), {
        hasRpc: false,
      }).users.isMemexHandleAvailable({ handle: "ada" }),
    ).toBe(false);
  });

  it("removes only the OpenRouter key from the current settings", async () => {
    const { users } = setup(() => ({ data: USER_ROW.settings }));

    const settings = await users.getCurrentUserSettings(USER_ID);

    expect(settings!.aiChat.config.openRouterApiKey).toBe("");
    expect(settings!.aiChat.config.openRouterApiKeyStatus).toMatchObject({
      valid: true,
    });
  });

  it("tells a missing profile from missing entitlements", async () => {
    const answers: DatabaseAnswer[] = [
      { data: null },
      { data: { entitlements: {} } },
      { data: { entitlements: USER_ROW.entitlements } },
    ];
    const { users } = setup(() => answers.shift());

    expect(await users.getEntitlementResolution(USER_ID)).toEqual({
      status: "missing_profile",
      entitlement: null,
    });
    expect(await users.getEntitlementResolution(USER_ID)).toEqual({
      status: "missing_entitlements",
      entitlement: null,
    });
    expect(await users.getEntitlementResolution(USER_ID)).toMatchObject({
      status: "ok",
      entitlement: ENTITLEMENT,
    });
  });
});
