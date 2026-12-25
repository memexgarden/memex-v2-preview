/** The completion of the onboarding, on the isolated backend. */
import { Effect } from "effect";
import { createClient } from "@supabase/supabase-js";
import { expect, it, onTestFinished } from "vitest";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import { completeOnboardingSubsteps } from "@app/common/features/core/utils/onboarding/onboarding-flow";
import { normalizeOnboardingPath } from "@app/common/features/core/utils/onboarding/onboarding-path";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import { createTestBackend } from "../../core/tests/api";
import { UsersLogic } from "../../users/logic/users-logic";
import { OnboardingLogic } from "./onboarding-logic";

const STARTED_AT = "2026-12-01T10:00:00.000Z";

/** An account in the tutorial. `beforeWrite` runs before each write of the completion. */
async function openTutorial(
  beforeWrite: (saveStep: () => Promise<void>) => Promise<void>,
) {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const { id: userId } = await backend.createUser();
  const { baseUrl, serviceRoleKey } = backend.stack;
  const gateway = withMemexApiRequests(fetch, [baseUrl]);
  const openStorage = (send: typeof fetch) =>
    new UsersStorage({
      storage: createClient<CommonDatabase>(baseUrl, serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { fetch: send },
      }),
    });
  const path = normalizeOnboardingPath({
    version: 3,
    questionnaire: { savingTargets: ["web"] },
    progress: {
      questionnaire: STARTED_AT,
      "extension-tutorial-started": STARTED_AT,
    },
  });
  const otherTab = openStorage(gateway);
  await otherTab.updateUser(userId, { onboardingPath: path });
  const saveStep = () =>
    otherTab.updateUser(userId, {
      onboardingPath: completeOnboardingSubsteps({
        path,
        substepIds: ["save-page-web"],
        now: STARTED_AT,
      }),
    });
  const user = openStorage(async (input, init) => {
    if (init?.method === "PATCH") await beforeWrite(saveStep);
    return gateway(input, init);
  });
  return {
    logic: new OnboardingLogic({
      storage: {},
      services: {},
      users: new UsersLogic({ storage: { user } }),
    }),
    userId,
    storedPath: async () => {
      const { rows } = await backend.db.query<{ path: OnboardingPathDoc }>(
        "select onboarding_path as path from public.user_profiles where id = $1",
        [userId],
      );
      return rows[0].path;
    },
  };
}

it("keeps a step that another tab saves while the onboarding completes", async () => {
  let saved = false;
  const { logic, userId, storedPath } = await openTutorial(async (saveStep) => {
    if (saved) return;
    saved = true;
    await saveStep();
  });

  const result = await Effect.runPromise(logic.complete(userId));

  expect(result.alreadyGranted).toBe(false);
  expect(result.path.progress).toMatchObject({
    "save-page-web": STARTED_AT,
    pricing: expect.any(String),
  });
  expect(await storedPath()).toEqual(result.path);
});

it("fails and keeps the other changes when they never leave a free moment", async () => {
  const { logic, userId, storedPath } = await openTutorial((saveStep) =>
    saveStep(),
  );

  await expect(Effect.runPromise(logic.complete(userId))).rejects.toThrow(
    "Other changes of the user profile kept this write out",
  );
  const { progress } = await storedPath();
  expect(progress["save-page-web"]).toBe(STARTED_AT);
  expect(progress.pricing).toBeUndefined();
});
