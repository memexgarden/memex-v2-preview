import {
  requireOk,
  serviceHeaders,
  serviceRows,
  type TestAccount,
} from "./fixtures-backend.ts";

type ProfileRow = { metadata: { x_com?: { handle?: string | null } } };

/** The X handle that the public profile of the account has stored. */
export async function storedXHandle(
  account: TestAccount,
): Promise<string | null> {
  const [profile] = await serviceRows<ProfileRow>("user_public_profiles", {
    select: "metadata",
    user_id: `eq.${account.id}`,
  });
  return profile?.metadata.x_com?.handle ?? null;
}

/**
 * Gives the profile a verified X handle, as a finished link with X leaves it.
 * A real link needs an X account.
 */
export async function storeXHandle(
  account: TestAccount,
  handle: string,
): Promise<void> {
  const [profile] = await serviceRows<ProfileRow>("user_public_profiles", {
    select: "metadata",
    user_id: `eq.${account.id}`,
  });
  await requireOk(
    `/api/v1/rest/user_public_profiles?user_id=eq.${encodeURIComponent(account.id)}`,
    {
      method: "PATCH",
      headers: { ...serviceHeaders(), prefer: "return=minimal" },
      body: JSON.stringify({
        metadata: { ...profile?.metadata, x_com: { handle } },
      }),
      operation: "Verified X handle",
    },
  );
}
