import { beforeAll, expect, it } from "vitest";
import {
  createTestBackend,
  type TestBackend,
  type TestUser,
} from "../../core/tests/api";
import {
  claimSharedResourceInvite,
  claimSharedResourceInviteOptions,
} from "./claim-shared-resource-invite";
import {
  createSharedLibraryEntryInvite,
  createSharedLibraryEntryInviteOptions,
} from "./create-shared-library-entry-invite";
import {
  deleteSharedResourceGrant,
  deleteSharedResourceGrantOptions,
} from "./delete-shared-resource-grant";
import {
  resolveSharedInvite,
  resolveSharedInviteOptions,
} from "./resolve-shared-invite";
import {
  createGuest,
  createSharingCaller,
  meetAfter,
  statementTimeout,
  type QueryStep,
} from "./test-sharing-caller";

const ALREADY_CLAIMED = {
  httpStatus: 409,
  errorCode: "SHARED_INVITE_ALREADY_CLAIMED",
  message: "This shared invite has already been claimed",
};
const NOT_FOUND = {
  httpStatus: 404,
  errorCode: "SHARED_INVITE_NOT_FOUND",
  message: "Shared invite not found",
};
const FOR_OTHER_EMAIL = {
  httpStatus: 403,
  errorCode: "SHARED_INVITE_FOR_OTHER_EMAIL",
  message: "This shared invite does not match the authenticated email address",
};

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  return () => backend.close();
});

/** A search that its owner shares through one invite. */
async function createInvite({ invitedEmail }: { invitedEmail?: string } = {}) {
  const owner = await backend.createUser();
  const sharedResourceId = crypto.randomUUID();
  const inviteId = crypto.randomUUID();
  await backend.db.query(
    `insert into public.shared_resources
       (id, owner_user_id, resource_type, access_mode, metadata)
     values ($1, $2, 'search_scope', 'granted', '{}')`,
    [sharedResourceId, owner.id],
  );
  await backend.db.query(
    `insert into public.shared_resource_invites
       (id, shared_resource_id, invited_by_user_id, invited_email,
        invited_email_normalized)
     values ($1, $2, $3, $4, $4)`,
    [inviteId, sharedResourceId, owner.id, invitedEmail ?? null],
  );
  /** Who holds the invite, and who has access to the search. */
  const readAccess = async () => {
    const invites = await backend.db.query<{ user_id: string | null }>(
      `select accepted_by_user_id as user_id
         from public.shared_resource_invites where id = $1`,
      [inviteId],
    );
    const grants = await backend.db.query<{ user_id: string }>(
      `select grantee_user_id as user_id from public.shared_resource_grants
        where shared_resource_id = $1 and revoked_at is null`,
      [sharedResourceId],
    );
    return {
      claimedBy: invites.rows[0]?.user_id,
      granted: grants.rows.map((grant) => grant.user_id),
    };
  };
  const claim = ({ id: userId }: Pick<TestUser, "id">, step?: QueryStep) =>
    createSharingCaller({ backend, userId, step }).call(
      claimSharedResourceInvite,
      { inviteId },
      claimSharedResourceInviteOptions,
    );
  return { inviteId, sharedResourceId, readAccess, claim };
}

it("gives an invite to one of two accounts that claim it at the same time", async () => {
  const { sharedResourceId, readAccess, claim } = await createInvite();
  const accounts = [await backend.createUser(), await backend.createUser()];
  const meet = meetAfter("GET shared_resource_invites", 2);

  const outcomes = await Promise.allSettled(
    accounts.map((account) => claim(account, meet)),
  );

  const { claimedBy, granted } = await readAccess();
  const winner = accounts.findIndex((account) => account.id === claimedBy);
  expect(outcomes[winner]).toEqual({
    status: "fulfilled",
    value: { sharedResourceId },
  });
  expect(outcomes[1 - winner]).toMatchObject({
    status: "rejected",
    reason: ALREADY_CLAIMED,
  });
  expect(granted).toEqual([claimedBy]);
});

it("lets one account claim its invite twice, also at the same time", async () => {
  const { sharedResourceId, readAccess, claim } = await createInvite();
  const account = await backend.createUser();
  const meet = meetAfter("GET shared_resource_invites", 2);

  expect(
    await Promise.all([claim(account, meet), claim(account, meet)]),
  ).toEqual([{ sharedResourceId }, { sharedResourceId }]);
  expect(await claim(account)).toEqual({ sharedResourceId });
  expect(await readAccess()).toEqual({
    claimedBy: account.id,
    granted: [account.id],
  });
});

it("keeps the invite for its account when the access is not stored", async () => {
  const { sharedResourceId, readAccess, claim } = await createInvite();
  const account = await backend.createUser();
  await expect(
    claim(account, async (query, send) =>
      query === "POST shared_resource_grants" ? statementTimeout() : send(),
    ),
  ).rejects.toMatchObject({ code: "57014" });
  expect(await readAccess()).toEqual({ claimedBy: account.id, granted: [] });

  await expect(claim(await backend.createUser())).rejects.toMatchObject(
    ALREADY_CLAIMED,
  );
  expect(await claim(account)).toEqual({ sharedResourceId });
  expect(await readAccess()).toEqual({
    claimedBy: account.id,
    granted: [account.id],
  });
});

it("refuses an invite that its owner revokes during the claim", async () => {
  const { inviteId, readAccess, claim } = await createInvite();
  const account = await backend.createUser();
  let isRevoked = false;
  await expect(
    claim(account, async (query, send) => {
      const answer = await send();
      if (query === "GET shared_resource_invites" && !isRevoked) {
        isRevoked = true;
        await backend.db.query(
          `update public.shared_resource_invites set revoked_at = now()
            where id = $1`,
          [inviteId],
        );
      }
      return answer;
    }),
  ).rejects.toMatchObject(NOT_FOUND);
  expect(await readAccess()).toEqual({ claimedBy: null, granted: [] });
});

it("leaves an invite open for the account with the invited address", async () => {
  const invited = await backend.createUser();
  const { sharedResourceId, readAccess, claim } = await createInvite({
    invitedEmail: invited.email,
  });
  await expect(claim(await backend.createUser())).rejects.toMatchObject(
    FOR_OTHER_EMAIL,
  );
  expect(await readAccess()).toEqual({ claimedBy: null, granted: [] });

  expect(await claim(invited)).toEqual({ sharedResourceId });
  expect(await readAccess()).toEqual({
    claimedBy: invited.id,
    granted: [invited.id],
  });
});

it("refuses an invite for an address to a guest account", async () => {
  const guest = await createGuest(backend);
  const { claim, readAccess } = await createInvite({
    invitedEmail: "invited@example.com",
  });
  await expect(claim(guest)).rejects.toMatchObject(FOR_OTHER_EMAIL);
  expect(await readAccess()).toEqual({ claimedBy: null, granted: [] });
});

it("answers a refused claim with its status, code and reason", async () => {
  const { inviteId, claim } = await createInvite();
  await claim(await backend.createUser());
  const { httpStatus, errorCode, message } = ALREADY_CLAIMED;
  expect(
    await backend.callFunction("claim-shared-resource-invite", {
      as: await backend.createUser(),
      body: { inviteId },
    }),
  ).toMatchObject({
    status: httpStatus,
    body: { error: message, message, errorCode },
  });
});

it("keeps the reason when the address of the account cannot be read", async () => {
  const invited = await backend.createUser();
  const { readAccess, claim } = await createInvite({
    invitedEmail: invited.email,
  });
  await expect(claim({ id: crypto.randomUUID() })).rejects.toMatchObject({
    message: "Authenticated user is missing an email address",
    cause: { status: 404, code: "user_not_found" },
  });
  expect(await readAccess()).toEqual({ claimedBy: null, granted: [] });
});

it("gives access through an invite until the owner removes it", async () => {
  const owner = await backend.createUser();
  const account = await backend.createUser();
  const sharedResourceId = crypto.randomUUID();
  const contentId = crypto.randomUUID();
  await backend.db.query(
    `insert into public.content_entities (id, type, user_id, metadata)
     values ($1, 'web', $2, '{"title": "Attention Is All You Need"}')`,
    [contentId, owner.id],
  );
  await backend.db.query(
    `insert into public.shared_resources
       (id, owner_user_id, resource_type, resource_id, access_mode, metadata)
     values ($1, $2, 'library_entry', $3, 'granted', '{}')`,
    [sharedResourceId, owner.id, contentId],
  );
  const readGrants = async () => {
    const { rows } = await backend.db.query(
      `select role, revoked_at is null as active
         from public.shared_resource_grants
        where shared_resource_id = $1 and grantee_user_id = $2`,
      [sharedResourceId, account.id],
    );
    return rows;
  };
  const invite = (userId: string) =>
    createSharingCaller({ backend, userId }).call(
      createSharedLibraryEntryInvite,
      { sharedResourceId, permission: "collaborate" },
      createSharedLibraryEntryInviteOptions,
    );
  const removeAccess = (userId: string) =>
    createSharingCaller({ backend, userId }).call(
      deleteSharedResourceGrant,
      { sharedResourceId, granteeUserId: account.id },
      deleteSharedResourceGrantOptions,
    );

  await expect(invite(account.id)).rejects.toThrow(
    "Shared library entry invite is not available",
  );
  const invited = await invite(owner.id);
  if (invited instanceof Response) throw new Error("Expected an invite");
  const { inviteId } = invited;
  const accountCaller = createSharingCaller({ backend, userId: account.id });
  expect(
    await accountCaller.call(
      resolveSharedInvite,
      { key: inviteId },
      resolveSharedInviteOptions,
    ),
  ).toEqual({ kind: "shared_resource_invite", inviteId });
  await accountCaller.call(
    claimSharedResourceInvite,
    { inviteId },
    claimSharedResourceInviteOptions,
  );
  expect(await readGrants()).toEqual([{ role: "writer", active: true }]);

  await expect(removeAccess(account.id)).rejects.toThrow(
    "Shared grant not found",
  );
  expect(await readGrants()).toEqual([{ role: "writer", active: true }]);
  expect(await removeAccess(owner.id)).toEqual({ success: true });
  expect(await readGrants()).toEqual([{ role: "writer", active: false }]);
});

it("answers an unknown invite with 404 and a missing key with 400", async () => {
  const visitor = createSharingCaller({ backend, userId: null });
  const resolve = (key: string) =>
    visitor.call(resolveSharedInvite, { key }, resolveSharedInviteOptions);
  await expect(resolve(crypto.randomUUID())).rejects.toMatchObject({
    httpStatus: 404,
    errorCode: "SHARED_INVITE_NOT_FOUND",
  });
  await expect(resolve(" ")).rejects.toMatchObject({
    httpStatus: 400,
    errorCode: "SHARED_INVITE_KEY_REQUIRED",
  });
});
