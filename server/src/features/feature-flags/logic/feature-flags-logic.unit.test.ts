import { describe, expect, test } from "vitest";
import type { UserDoc } from "@app/common/features/users/types";
import {
  FeatureFlagsLogic,
  isFeatureEnabledForUser,
  requireFeatureForUser,
} from "./feature-flags-logic";
import type { FeatureFlagsLogicDeps } from "../types";

const BETA_FLAG = "beta-flag";
const ADMIN_FLAG = "admin-flag";
const PLAN_FLAG = "plan-flag";

const user = (params: {
  id: string;
  flags?: Record<string, boolean>;
  isAdmin?: boolean;
  betaChannel?: boolean;
  currentPlanId?: string;
}) =>
  ({
    id: params.id,
    isAdmin: params.isAdmin ?? false,
    betaChannel: params.betaChannel ?? false,
    entitlements: params.currentPlanId
      ? { currentPlanId: params.currentPlanId }
      : null,
    settings: { featureFlags: { config: params.flags ?? {} } },
  }) as unknown as UserDoc;

function createDeps(
  users: UserDoc[],
  overrides: Partial<FeatureFlagsLogicDeps> = {},
): FeatureFlagsLogicDeps {
  return {
    storage: {
      user: {
        getUser: async (userId) =>
          users.find((candidate) => candidate.id === userId) ?? null,
      },
    },
    isDevMode: false,
    definitions: [
      { id: BETA_FLAG, label: "Beta", channel: "privateBeta" },
      { id: ADMIN_FLAG, label: "Admin", channel: "admin" },
      {
        id: PLAN_FLAG,
        label: "Plan",
        channel: "publicBeta",
        allowedPlanIds: ["lifetime"],
      },
    ],
    ...overrides,
  };
}

describe("feature flags of a user", () => {
  test("a saved flag is on only for a user with access to its channel", async () => {
    const flags = { [BETA_FLAG]: true, [ADMIN_FLAG]: true };
    const deps = createDeps([
      user({ id: "plain", flags }),
      user({ id: "beta", flags, betaChannel: true }),
      user({ id: "admin", flags, isAdmin: true }),
      user({ id: "not-saved", isAdmin: true }),
    ]);

    const read = (flagId: string) =>
      Promise.all(
        ["plain", "beta", "admin", "not-saved", "missing"].map((id) =>
          isFeatureEnabledForUser(deps, id, flagId),
        ),
      );
    expect(await read(BETA_FLAG)).toEqual([false, true, true, false, false]);
    expect(await read(ADMIN_FLAG)).toEqual([false, false, true, false, false]);
  });

  test("a flag with plans is on only for those plans", async () => {
    const flags = { [PLAN_FLAG]: true };
    const deps = createDeps([
      user({ id: "pro", flags, currentPlanId: "lifetime" }),
      user({ id: "free", flags, currentPlanId: "free" }),
    ]);

    expect(await isFeatureEnabledForUser(deps, "pro", PLAN_FLAG)).toBe(true);
    expect(await isFeatureEnabledForUser(deps, "free", PLAN_FLAG)).toBe(false);
  });

  test("development mode opens the admin channel", async () => {
    const deps = createDeps(
      [user({ id: "plain", flags: { [ADMIN_FLAG]: true } })],
      { isDevMode: true },
    );

    expect(await isFeatureEnabledForUser(deps, "plain", ADMIN_FLAG)).toBe(true);
  });

  test("a required flag that is off gives an access error with its id", async () => {
    const deps = createDeps([
      user({ id: "beta", flags: { [BETA_FLAG]: true }, betaChannel: true }),
    ]);

    await expect(
      requireFeatureForUser(deps, "beta", BETA_FLAG),
    ).resolves.toBeUndefined();
    await expect(
      requireFeatureForUser(deps, "beta", ADMIN_FLAG),
    ).rejects.toMatchObject({
      name: "FeatureFlagAccessError",
      code: "FEATURE_FLAG_DISABLED",
      flagId: ADMIN_FLAG,
    });
  });

  test("the class gives the same answers as the functions", async () => {
    const logic = new FeatureFlagsLogic(
      createDeps([
        user({ id: "beta", flags: { [BETA_FLAG]: true }, betaChannel: true }),
      ]),
    );

    expect(await logic.isFeatureEnabledForUser("beta", BETA_FLAG)).toBe(true);
    expect(await logic.isFeatureEnabledForUser("beta", ADMIN_FLAG)).toBe(false);
    await expect(
      logic.requireFeatureForUser("beta", ADMIN_FLAG),
    ).rejects.toMatchObject({ flagId: ADMIN_FLAG });
  });
});
