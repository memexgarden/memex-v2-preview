/** The functions of one process share their code, services and workflows. */
import { afterAll, beforeAll, expect, it } from "vitest";
import type { CompleteOnboardingOutput } from "@app/common/features/onboarding/handlers/types";
import { createTestBackend, type TestBackend, type TestUser } from "./api";

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
});

afterAll(() => backend.close());

const complete = (user: TestUser) =>
  backend.callFunction<CompleteOnboardingOutput>("complete-onboarding", {
    as: user,
    body: {},
  });
// It reads the profile and then refuses an account without a subscription.
const openPortal = (user: TestUser) =>
  backend.callFunction("create-billing-portal", { as: user, body: {} });

/** Marks the pricing step as done in another process, at its own time. */
async function finishPricing(user: TestUser): Promise<string> {
  const { rows } = await backend.db.query<{ pricing: string }>(
    `update public.user_profiles
        set onboarding_path = jsonb_set(
          onboarding_path, '{progress,pricing}', to_jsonb(clock_timestamp()))
      where id = $1
      returning onboarding_path->'progress'->>'pricing' as pricing`,
    [user.id],
  );
  return rows[0]!.pricing;
}

it("shows a function the profile that changed after another function read it", async () => {
  const user = await backend.createUser();
  expect((await openPortal(user)).status).toBe(500);
  const pricing = await finishPricing(user);

  const { body } = await complete(user);

  expect(body).toMatchObject({
    alreadyGranted: true,
    path: { progress: { pricing } },
  });
});

it("keeps two accounts apart that call several functions at once", async () => {
  const users = await Promise.all([backend.createUser(), backend.createUser()]);
  const pricing = await Promise.all(users.map(finishPricing));
  expect(pricing[0]).not.toBe(pricing[1]);

  // One completion for each account: a profile change gives up when many others
  // change the same profile at the same time.
  const answers = await Promise.all(
    users.map(async (user, owner) => {
      const reads = Array.from({ length: 6 }, () => openPortal(user));
      const answer = await complete(user);
      await Promise.all(reads);
      return { owner, answer };
    }),
  );

  for (const { owner, answer } of answers) {
    expect(answer.body.path.progress.pricing).toBe(pricing[owner]);
  }
});
