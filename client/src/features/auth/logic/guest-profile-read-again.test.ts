import { expect, it } from "vitest";
import { setupAuthAccounts } from "../utils/test-auth-accounts";

it("reads the profile of a guest again when the sign-in found none", async () => {
  const { logic, sql, guest } = await setupAuthAccounts();
  const { rows } = await sql.query(
    "delete from public.user_profiles where id = $1 returning *",
    [guest.user.id],
  );
  expect(rows).toHaveLength(1);
  expect(await logic.ensureAnonymousUser()).toBeNull();
  // The new session starts a profile load of its own, which can end later.
  expect(await logic.getCachedCurrentUser()).toBeNull();

  await sql.query(
    `insert into public.user_profiles
     select * from jsonb_populate_record(null::public.user_profiles, $1::jsonb)`,
    [JSON.stringify(rows[0])],
  );

  expect(await logic.hydrateCurrentUserProfile()).toMatchObject({
    id: guest.user.id,
  });
}, 30_000);
