import { expect, it, onTestFinished, vi } from "vitest";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  runOnTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { SharedResourceInvitePageLogic } from "./shared-resource-invite-page-logic";

runOnTestServer();

const CLAIM = "claim-shared-resource-invite";

/** The page that the first account opens for an invite of the second account. */
async function setupInvitePage() {
  const app = await setupSharedReadApp();
  const { sql, firstUser, secondUser, bgModules } = app;
  const createInvite = async () => {
    const inviteId = crypto.randomUUID();
    const sharedResourceId = crypto.randomUUID();
    await sql.query(
      `insert into public.shared_resources
         (id, owner_user_id, resource_type, access_mode, metadata)
       values ($1, $2, 'search_scope', 'granted', '{}')`,
      [sharedResourceId, secondUser.id],
    );
    await sql.query(
      `insert into public.shared_resource_invites
         (id, shared_resource_id, invited_by_user_id) values ($1, $2, $3)`,
      [inviteId, sharedResourceId, secondUser.id],
    );
    return { inviteId, sharedResourceId };
  };
  const invite = await createInvite();
  /** Who accepted the invite, and who can open its resource. */
  const readAccess = async ({ inviteId, sharedResourceId }: typeof invite) => {
    const invites = await sql.query<{ accepted_by_user_id: string | null }>(
      `select accepted_by_user_id from public.shared_resource_invites
        where id = $1`,
      [inviteId],
    );
    const grants = await sql.query<{ grantee_user_id: string }>(
      `select grantee_user_id from public.shared_resource_grants
        where shared_resource_id = $1 and revoked_at is null`,
      [sharedResourceId],
    );
    return {
      acceptedBy: invites.rows[0]?.accepted_by_user_id,
      grantedTo: grants.rows.map((row) => row.grantee_user_id),
    };
  };
  const { holdEach } = watchCloudCalls(app);
  const navigate = vi.fn();
  const inputs = {
    inviteId: invite.inviteId,
    searchString: `?sharedInvite=${invite.inviteId}`,
    search: bgModules.search,
    navigate,
  };
  const logic = new SharedResourceInvitePageLogic({
    errorHandling: bgModules.errorHandling,
    initialInputs: inputs,
  });
  onTestFinished(() => logic.cleanup());
  return {
    ...app,
    ...invite,
    invite,
    createInvite,
    readAccess,
    logic,
    inputs,
    navigate,
    holdClaims: () => holdEach(CLAIM),
  };
}

it("opens the shared resource of a claimed invite", async () => {
  const { logic, navigate, invite, readAccess, firstUser, capturedErrors } =
    await setupInvitePage();
  await logic.initialize();
  await expect.poll(() => logic.state.loadState).toBe("success");
  expect(navigate).toHaveBeenCalledExactlyOnceWith(
    `/dashboard?sharedResourceId=${invite.sharedResourceId}`,
    { replace: true },
  );
  expect(await readAccess(invite)).toEqual({
    acceptedBy: firstUser.id,
    grantedTo: [firstUser.id],
  });
  expect(capturedErrors).toEqual([]);
});

it("shows and reports one time that another account has the invite", async () => {
  const { logic, sql, navigate, inviteId, secondUser, capturedErrors } =
    await setupInvitePage();
  await sql.query(
    `update public.shared_resource_invites
        set accepted_by_user_id = $2, accepted_at = now() where id = $1`,
    [inviteId, secondUser.id],
  );
  await logic.initialize();
  await expect.poll(() => logic.state.loadState).toBe("error");
  expect(logic.state.errorMessage).toContain(
    "This shared invite has already been claimed",
  );
  await expect.poll(() => capturedErrors).toHaveLength(1);
  expect(navigate).not.toHaveBeenCalled();
});

it("reports a claim that fails after the page closed", async () => {
  const { logic, navigate, holdClaims, capturedErrors } =
    await setupInvitePage();
  const claims = holdClaims();
  await logic.initialize();
  const claim = await claims.next();
  await logic.cleanup();
  claim.fail(new Error("offline"));
  await expect.poll(() => capturedErrors).toHaveLength(1);
  expect(navigate).not.toHaveBeenCalled();
});

it("reports the failed claim of an older invite and opens the newer one", async () => {
  const app = await setupInvitePage();
  const { logic, inputs, navigate, createInvite, holdClaims } = app;
  const { invite, readAccess, firstUser, capturedErrors } = app;
  const newer = await createInvite();
  const claims = holdClaims();
  await logic.initialize();
  const olderClaim = await claims.next();
  logic.receiveInputs({ ...inputs, inviteId: newer.inviteId });
  const newerClaim = await claims.next(1);

  olderClaim.fail(new Error("offline"));
  await expect.poll(() => capturedErrors).toHaveLength(1);
  expect(logic.state).toEqual({ loadState: "running", errorMessage: null });

  newerClaim.release();
  await expect.poll(() => logic.state.loadState).toBe("success");
  expect(navigate).toHaveBeenCalledExactlyOnceWith(
    `/dashboard?sharedResourceId=${newer.sharedResourceId}`,
    { replace: true },
  );
  expect(await readAccess(newer)).toEqual({
    acceptedBy: firstUser.id,
    grantedTo: [firstUser.id],
  });
  expect(await readAccess(invite)).toEqual({ acceptedBy: null, grantedTo: [] });
});
