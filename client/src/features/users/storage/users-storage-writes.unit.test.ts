import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { hydrateUserSettingsFromStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import {
  createUsersDatabase,
  operationOf,
  writtenRow,
  type DatabaseAnswer,
  type DatabaseCall,
} from "./test-users-database";

const USER_ID = "user-1";
const NOW = "2026-12-22T12:00:00.000Z";
const missingColumn = (name: string) => ({
  error: { message: `Could not find the '${name}' column` },
});

const setup = (
  answer: (call: DatabaseCall) => DatabaseAnswer | undefined = () => undefined,
  options?: { hasRpc?: boolean },
) => {
  const database = createUsersDatabase(answer, options);
  return {
    ...database,
    users: new UsersStorage({ storage: database.storage }),
  };
};

/** Answers the calls in order, then with an empty success. */
const inOrder = (...answers: (DatabaseAnswer | undefined)[]) =>
  setup(() => answers.shift());

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW) });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("UsersStorage.createUser", () => {
  const newUser = { id: USER_ID, email: "ada@example.com" };

  it("writes the private profile, then the public profile", async () => {
    const { users, calls } = setup();

    const result = await users.createUser({
      ...newUser,
      name: "Ada",
      memexHandle: " ada ",
      twitterHandle: "ada_x",
      now: Date.parse("2026-01-01T00:00:00.000Z"),
    });

    expect(result).toEqual({ id: USER_ID });
    expect(calls.map(operationOf)).toEqual([
      "upsert user_profiles",
      "upsert user_public_profiles",
    ]);
    expect(writtenRow(calls[0])).toMatchObject({
      id: USER_ID,
      email: "ada@example.com",
      featurebase_signed_up: false,
      settings: {},
      entitlements: {},
      created_at: "2026-01-01T00:00:00.000Z",
    });
    expect(calls[1]!.steps[0]).toEqual([
      "upsert",
      expect.objectContaining({
        user_id: USER_ID,
        display_name: "Ada",
        memex_handle: "ada",
        metadata: expect.objectContaining({
          x_com: expect.objectContaining({ handle: "ada_x" }),
        }),
      }),
      { onConflict: "user_id" },
    ]);
  });

  it("leaves out each column that an older schema does not have", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { users, calls } = inOrder(
      missingColumn("onboarding_path"),
      missingColumn("featurebase_signed_up"),
      missingColumn("beta_channel"),
      missingColumn("signup_ip_address"),
    );

    await users.createUser(newUser);

    expect(calls).toHaveLength(6);
    const written = Object.keys(writtenRow(calls[4]));
    for (const column of [
      "onboarding_path",
      "featurebase_signed_up",
      "beta_channel",
      "likely_time_zone",
      "likely_time_zone_source",
      "signup_ip_address",
      "signup_ip_address_source",
    ]) {
      expect(Object.keys(writtenRow(calls[0]))).toContain(column);
      expect(written).not.toContain(column);
    }
    expect(warn).toHaveBeenCalledOnce();
  });

  it("waits for the account row, then writes again", async () => {
    const delay = { error: { message: "violates user_profiles_id_fkey" } };
    const { users, calls } = inOrder(delay, delay);
    const creating = users.createUser(newUser);

    await vi.advanceTimersByTimeAsync(199);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(201);

    expect(await creating).toEqual({ id: USER_ID });
    expect(calls).toHaveLength(4);
  });

  it("fails at once for another error, and for a failed public profile", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failed = inOrder({ error: { code: "42501" } });
    await expect(failed.users.createUser(newUser)).rejects.toThrow(
      "Failed to create user: 42501",
    );
    expect(failed.calls).toHaveLength(1);

    const publicError = new Error("Handle taken");
    await expect(
      inOrder(undefined, { error: publicError }).users.createUser(newUser),
    ).rejects.toBe(publicError);
  });
});

describe("UsersStorage.updateUser", () => {
  it("writes private values without the public profile", async () => {
    const { users, calls } = setup();

    await users.updateUser(USER_ID, { email: "new@example.com" });

    expect(calls).toEqual([
      {
        target: "user_profiles",
        steps: [
          ["update", { updated_at: NOW, email: "new@example.com" }],
          ["eq", "id", USER_ID],
        ],
      },
    ]);
  });

  it("writes public values, then touches the private profile", async () => {
    const { users, calls } = setup();

    await users.updateUser(USER_ID, { name: "Ada", memexHandle: " " });

    expect(calls.map(operationOf)).toEqual([
      "upsert user_public_profiles",
      "update user_profiles",
    ]);
    expect(writtenRow(calls[0])).toEqual({
      user_id: USER_ID,
      updated_at: NOW,
      display_name: "Ada",
      memex_handle: null,
    });
    expect(writtenRow(calls[1])).toEqual({ updated_at: NOW });
  });

  it("keeps the other public metadata when one value changes", async () => {
    const { users, calls } = inOrder({
      data: {
        user_id: USER_ID,
        metadata: {
          x_com: { handle: "ada_x", user_id: "x-1" },
          social_links: { website: "https://old.example.com" },
        },
      },
    });

    await users.updateUser(USER_ID, { twitterHandle: "new_x" });

    expect(calls.map(operationOf)).toEqual([
      "select user_public_profiles",
      "upsert user_public_profiles",
      "update user_profiles",
    ]);
    const { metadata } = writtenRow(calls[1]) as {
      metadata: { x_com: object };
    };
    expect(metadata.x_com).toMatchObject({ handle: "new_x", user_id: "x-1" });
    expect(JSON.stringify(metadata)).toContain("https://old.example.com");
  });

  it("writes again without the columns that an older schema does not have", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { users, calls } = inOrder(
      missingColumn("onboarding_path"),
      missingColumn("featurebase_signed_up"),
      missingColumn("beta_channel"),
    );

    await users.updateUser(USER_ID, {
      email: "new@example.com",
      onboardingPath: {} as never,
      featurebaseSignedUp: true,
      betaChannel: true,
    });

    expect(calls).toHaveLength(4);
    expect(writtenRow(calls[3])).toEqual({
      updated_at: NOW,
      email: "new@example.com",
    });
  });

  it("does not write the public profile after a failed private write", async () => {
    const error = new Error("Refused");
    const { users, calls } = inOrder({ error });

    await expect(
      users.updateUser(USER_ID, { email: "a@b.c", name: "Ada" }),
    ).rejects.toBe(error);
    expect(calls).toHaveLength(1);
  });

  it("clears the cached user before and after the write", async () => {
    let email = "old@example.com";
    let users!: UsersStorage;
    let duringWrite: Promise<unknown> | undefined;
    const database = createUsersDatabase(({ steps }) => {
      if (steps[0]![0] === "select") return { data: { id: USER_ID, email } };
      duringWrite = users.getUser(USER_ID);
      return undefined;
    });
    users = new UsersStorage({ storage: database.storage });
    await users.getUser(USER_ID);

    const updating = users.updateUser(USER_ID, { email: "new@example.com" });
    await updating;
    expect(await duringWrite).toMatchObject({ email: "old@example.com" });
    email = "new@example.com";

    expect(await users.getUser(USER_ID)).toMatchObject({
      email: "new@example.com",
    });
    expect(
      database.calls.filter(({ steps }) => steps[0]![0] === "select"),
    ).toHaveLength(3);
  });

  it("clears the cached user when only the first of two writes succeeds", async () => {
    let email = "old@example.com";
    let users!: UsersStorage;
    const failure = new Error("Handle taken");
    const database = createUsersDatabase((call) => {
      if (call.steps[0]![0] === "select")
        return { data: { id: USER_ID, email } };
      if (call.target === "user_public_profiles") return { error: failure };
      // Another reader caches the user before this write is stored.
      return users.getUser(USER_ID).then(() => {
        email = "new@example.com";
        return {};
      });
    });
    users = new UsersStorage({ storage: database.storage });

    await expect(
      users.updateUser(USER_ID, { email: "new@example.com", name: "Ada" }),
    ).rejects.toBe(failure);

    expect(await users.getUser(USER_ID)).toMatchObject({
      email: "new@example.com",
    });
  });
});

describe("UsersStorage settings writes", () => {
  const stored = {
    aiChat: { openRouterApiKey: "secret-key-value" },
    mcpServer: { apiKey: "mcp-secret" },
    legacyFirebaseUid: "old-1",
  };
  const cleanSettings = () => {
    const settings = hydrateUserSettingsFromStorage(null);
    settings.aiChat.config = {
      ...settings.aiChat.config,
      openRouterApiKey: "",
      openRouterApiKeyStatus: { valid: true, maskedKey: "s" },
    };
    settings.mcpServer.config = { ...settings.mcpServer.config, apiKey: "" };
    return settings;
  };
  const save = async (
    write: (users: UsersStorage) => Promise<void>,
  ): Promise<Record<string, Record<string, unknown>>> => {
    const { users, calls } = inOrder({ data: { settings: stored } });
    await write(users);
    expect(calls.map(operationOf)).toEqual([
      "select user_profiles",
      "update user_profiles",
    ]);
    return writtenRow(calls[1]).settings as never;
  };

  it("keeps the stored secrets and the system values by default", async () => {
    const written = await save((users) =>
      users.setUserSettings(USER_ID, cleanSettings()),
    );

    expect(written.aiChat!.openRouterApiKey).toBe("secret-key-value");
    expect(written.mcpServer!.apiKey).toBe("mcp-secret");
    expect(written.legacyFirebaseUid).toBe("old-1");
  });

  it("keeps only a hidden OpenRouter key when the caller sets the secrets", async () => {
    const written = await save((users) =>
      users.setUserSettings(USER_ID, cleanSettings(), {
        preserveSensitiveSettings: false,
      }),
    );
    expect(written.aiChat!.openRouterApiKey).toBe("secret-key-value");
    expect(written.mcpServer!.apiKey).toBe("");

    const removed = cleanSettings();
    removed.aiChat.config.openRouterApiKeyStatus = null;
    expect(
      (
        await save((users) =>
          users.setUserSettings(USER_ID, removed, {
            preserveSensitiveSettings: false,
          }),
        )
      ).aiChat!.openRouterApiKey,
    ).toBe("");
  });

  it("merges a partial update with the stored settings", async () => {
    const { hideScrollbars } = hydrateUserSettingsFromStorage({
      hideScrollbars: { enabled: true },
    });

    const written = await save((users) =>
      users.updateUserSettings(USER_ID, { hideScrollbars }),
    );

    expect(written.hideScrollbars).toEqual({ enabled: true });
    expect(written.aiChat!.openRouterApiKey).toBe("secret-key-value");
    expect(written.legacyFirebaseUid).toBe("old-1");
  });
});

describe("UsersStorage usage balance", () => {
  const patched = {
    created_at_ms: 1,
    updated_at_ms: null,
    status: "cancelled",
    lemonsqueezy_id: null,
    current_plan_id: null,
    usage_balance_payg_micros: 5,
    usage_balance_subscription_micros: null,
  };

  it("sends one patch with empty values for what does not change", async () => {
    const { users, calls } = setup(() => ({ data: [patched] }));

    const entitlement = await users.patchEntitlementAtomically({
      userId: USER_ID,
      usageBalancePaygMicrosDelta: 5,
      updatedAt: 9,
    });

    expect(calls).toEqual([
      {
        target: "memex_patch_user_entitlements",
        steps: [
          [
            "rpc",
            {
              p_user_id: USER_ID,
              p_usage_balance_payg_micros_delta: 5,
              p_usage_balance_subscription_micros_delta: 0,
              p_set_usage_balance_payg_micros: null,
              p_set_usage_balance_subscription_micros: null,
              p_status: null,
              p_lemonsqueezy_id: null,
              p_current_plan_id: null,
              p_updated_at_ms: 9,
              p_self_host_preordered_at_ms: null,
            },
          ],
        ],
      },
    ]);
    expect(entitlement).toMatchObject({
      createdAt: 1,
      updatedAt: 9,
      status: "cancelled",
      usageBalancePaygMicros: 5,
      usageBalanceSubscriptionMicros: 0,
    });
  });

  it.each([
    [
      (users: UsersStorage) => users.addSubscriptionUsageBalance(USER_ID, 3),
      { p_usage_balance_subscription_micros_delta: 3, p_status: "active" },
    ],
    [
      (users: UsersStorage) => users.addPayAsYouGoUsageBalance(USER_ID, 3),
      { p_usage_balance_payg_micros_delta: 3, p_status: null },
    ],
    [
      (users: UsersStorage) => users.setSubscriptionId(USER_ID, "ls-1"),
      { p_lemonsqueezy_id: "ls-1" },
    ],
    [
      (users: UsersStorage) => users.cancelSubscription(USER_ID),
      { p_status: "cancelled" },
    ],
  ])("patches the balance or the subscription (%#)", async (write, args) => {
    const { users, calls } = setup(() => ({ data: [patched] }));

    await write(users);

    expect(calls[0]!.steps[0]![1]).toMatchObject({
      ...args,
      p_updated_at_ms: Date.parse(NOW),
    });
  });

  it("reports the balance after a use, and why a use failed", async () => {
    const { users } = inOrder(
      {
        data: [
          {
            success: true,
            reason: "odd",
            usage_balance_payg_micros: 3,
            usage_balance_subscription_micros: 2,
          },
        ],
      },
      { data: [{ success: null, reason: "missing_profile" }] },
      { data: [] },
    );
    const use = () =>
      users.consumeUsageBalanceAtomically({ userId: USER_ID, usageMicros: 4 });

    expect(await use()).toEqual({
      success: true,
      reason: "ok",
      remainingUsageBalance: {
        usageBalancePaygMicros: 3,
        usageBalanceSubscriptionMicros: 2,
      },
    });
    expect(await use()).toMatchObject({
      success: false,
      reason: "missing_profile",
    });
    await expect(use()).rejects.toThrow(
      "Usage balance consumption RPC returned no data",
    );
  });

  it("clears the cached user only after a change", async () => {
    let success = false;
    const { users, calls } = setup(({ target }) =>
      target === "user_profiles"
        ? { data: { id: USER_ID } }
        : { data: [{ ...patched, success }] },
    );
    const use = () =>
      users.consumeUsageBalanceAtomically({ userId: USER_ID, usageMicros: 4 });
    const reads = async () => {
      await users.getUser(USER_ID);
      return calls.filter(({ target }) => target === "user_profiles").length;
    };
    await reads();

    await use();
    expect(await reads()).toBe(1);
    success = true;
    await use();
    expect(await reads()).toBe(2);
    await users.patchEntitlementAtomically({ userId: USER_ID });
    expect(await reads()).toBe(3);
  });

  it("repeats a locked write three times with a longer wait", async () => {
    const locked = { error: { code: "40P01" } };
    const { users, calls } = setup(() => locked);
    const failed = expect(users.cancelSubscription(USER_ID)).rejects.toEqual(
      locked.error,
    );

    const counts: number[] = [];
    for (const wait of [39, 1, 79, 1, 119, 1]) {
      await vi.advanceTimersByTimeAsync(wait);
      counts.push(calls.length);
    }
    await failed;
    expect(counts).toEqual([1, 2, 2, 3, 3, 4]);

    const refused = setup(() => ({ error: { code: "42501" } }));
    await expect(refused.users.cancelSubscription(USER_ID)).rejects.toEqual({
      code: "42501",
    });
    expect(refused.calls).toHaveLength(1);
  });

  it("needs RPC support for an atomic write", async () => {
    const { users } = setup(undefined, { hasRpc: false });

    await expect(users.cancelSubscription(USER_ID)).rejects.toThrow(
      "Atomic entitlement RPCs are unavailable",
    );
    await expect(
      users.consumeUsageBalanceAtomically({ userId: USER_ID, usageMicros: 1 }),
    ).rejects.toThrow("Atomic entitlement RPCs are unavailable");
  });
});
