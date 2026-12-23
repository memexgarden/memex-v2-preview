import { expect, it, onTestFinished, vi } from "vitest";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  SharedInviteRouteLogic,
  type SharedInviteRouteLogicProps,
} from "./shared-invite-route-logic";

const INVITE_ID = "3f2b8c1e-6d4a-4f7b-9a53-0c1d2e3f4a5b";
const CLAIM = "claim-shared-resource-invite";

/** The invite page of a signed-in user with the real background modules. Only the cloud service gives test answers. */
async function setupInvitePage(invite: unknown) {
  const app = await setupSharedReadApp();
  const { cloud, bgModules } = app;
  cloud.setMockResponse("resolve-shared-invite", invite);
  const calls = vi.spyOn(cloud, "callFunction");
  const navigate = vi.fn();
  const inputs: SharedInviteRouteLogicProps = {
    key: INVITE_ID,
    pathname: "/invite",
    searchString: "",
    search: bgModules.search,
    navigate,
    buildAuthRedirectPath: () => "/sign-in",
  };
  const logic = new SharedInviteRouteLogic({
    auth: bgModules.auth,
    errorHandling: bgModules.errorHandling,
    initialInputs: inputs,
  });
  onTestFinished(() => logic.cleanup());
  const requests = () => calls.mock.calls.map(([name]) => String(name));
  return { ...app, logic, inputs, navigate, requests };
}

it("shows and reports an invite answer that has no route", async () => {
  const { logic, navigate, capturedErrors } = await setupInvitePage(undefined);
  await logic.initialize();
  await expect.poll(() => logic.state.errorMessage).not.toBeNull();
  await expect.poll(() => capturedErrors).toHaveLength(1);
  expect(navigate).not.toHaveBeenCalled();
});

it("finishes a submitted claim after the page closes and starts no later step", async () => {
  const { logic, cloud, navigate, requests, capturedErrors } =
    await setupInvitePage({
      kind: "shared_resource_invite",
      inviteId: INVITE_ID,
    });
  const started = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<unknown>();
  let claimed = false;
  cloud.setMockResponse(CLAIM, async () => {
    started.resolve();
    const result = await answer.promise;
    claimed = true;
    return result;
  });
  await logic.initialize();
  await started.promise;
  await logic.cleanup();
  answer.resolve({ sharedResourceId: "shared-1" });
  await expect.poll(() => claimed).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(requests().at(-1)).toBe(CLAIM);
  expect(navigate).not.toHaveBeenCalled();
  expect(capturedErrors).toEqual([]);
});

it("opens the claimed resource", async () => {
  const { logic, cloud, navigate } = await setupInvitePage({
    kind: "shared_resource_invite",
    inviteId: INVITE_ID,
  });
  cloud.setMockResponse(CLAIM, { sharedResourceId: "shared-1" });
  cloud.setMockResponse("get-shared-resource", {
    resourceType: "library_entry",
    contentType: "web",
    sharedResourceId: "shared-1",
    libraryEntryId: "entry-1",
    entities: [],
  });
  await logic.initialize();
  await expect.poll(() => navigate.mock.calls.length).toBe(1);
  expect(navigate.mock.calls[0]?.[0]).toContain("entry-1");
  expect(navigate.mock.calls[0]?.[0]).toContain("sharedResourceId=shared-1");
});
