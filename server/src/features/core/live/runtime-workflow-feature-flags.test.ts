import {
  NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID,
  X_SYNC_FEATURE_FLAG_ID,
} from "@app/common/features/feature-flags/types";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import { expect, onTestFinished, test } from "vitest";
import { createTestBackend } from "../tests/api";
import { createFakeBackend } from "./test-fake-backend";

test.each(["searchRuntimeWorkflow", "mcpRuntimeWorkflow"] as const)(
  "%s reads the saved flags from the Storage of the caller",
  async (name) => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    const beta = await backend.createUser();
    const plain = await backend.createUser();
    await backend.db.query(
      `update public.user_profiles
          set beta_channel = true,
              settings = jsonb_set(coalesce(settings, '{}'), '{featureFlags}', $2)
        where id = $1`,
      [
        beta.id,
        JSON.stringify({ [NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID]: true }),
      ],
    );
    const caller = {
      storage: { user: new UsersStorage({ storage: backend.serviceClient }) },
    };
    // These workflows get no Storage of their own, so any use of it throws.
    const workflow = createFakeBackend().workflows[name];

    expect(
      await workflow.isFeatureEnabledForUser(
        caller,
        beta.id,
        NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID,
      ),
    ).toBe(true);
    expect(
      await workflow.isFeatureEnabledForUser(
        caller,
        beta.id,
        X_SYNC_FEATURE_FLAG_ID,
      ),
    ).toBe(false);
    expect(
      await workflow.isFeatureEnabledForUser(
        caller,
        plain.id,
        NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID,
      ),
    ).toBe(false);
  },
);
