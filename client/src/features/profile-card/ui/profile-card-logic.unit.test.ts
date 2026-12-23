import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { PublicUserProfile } from "@app/common/features/users/handlers/types";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { ProfileCardLogic } from "./profile-card-logic";

interface ProfilesResponse {
  profilesByUserId: Record<string, PublicUserProfile>;
}

function profileResponse(userId: string): ProfilesResponse {
  const profile: PublicUserProfile = {
    userId,
    name: `Name ${userId}`,
    bio: null,
    socials: {
      memex: null,
      x_com: null,
      website: null,
      facebook: null,
      reddit: null,
      tiktok: null,
      instagram: null,
      substack: null,
      other: [],
    },
  };
  return { profilesByUserId: { [userId]: profile } };
}

async function openCard() {
  const app = await setupSharedReadApp();
  const requests: PromiseWithResolvers<ProfilesResponse>[] = [];
  app.cloud.setMockResponse("get-user-profiles-by-ids", () => {
    const request = Promise.withResolvers<ProfilesResponse>();
    requests.push(request);
    return request.promise;
  });
  const userId = app.second.user.id;
  const logic = new ProfileCardLogic({
    globalLogic: app.globalLogic,
    errorHandling: app.bgModules.errorHandling,
    initialInputs: { userId, cachedProfile: null },
  });
  await logic.initialize();
  onTestFinished(() => logic.cleanup());
  logic.scheduleOpen();
  await vi.waitFor(() => expect(requests).toHaveLength(1));
  expect(logic.state.loadState).toBe("running");
  const reports = () =>
    app.capturedErrors.filter(
      (event) =>
        event.type === "captureError" &&
        event.options?.context === "profile-card:load-profile",
    );
  return { logic, requests, reports, userId, otherUserId: app.first.user.id };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("ProfileCardLogic profile load", () => {
  it("shows and reports a failure while the card is mounted", async () => {
    const { logic, requests, reports } = await openCard();
    requests[0].reject(new Error("profile failed"));
    await vi.waitFor(() => expect(logic.state.loadState).toBe("error"));
    expect(logic.state.loadError).toContain("profile failed");
    await vi.waitFor(() => expect(reports()).toHaveLength(1));
  });

  it("reports nothing after the card unmounts", async () => {
    const { logic, requests, reports } = await openCard();
    await logic.cleanup();
    requests[0].reject(new Error("profile failed"));
    await settled();
    expect(reports()).toEqual([]);
  });

  it("finishes the load after the card restarts", async () => {
    const { logic, requests, userId } = await openCard();
    await logic.cleanup();
    await logic.initialize();
    await settled();
    for (const request of requests) request.resolve(profileResponse(userId));
    await vi.waitFor(() => expect(logic.state.loadState).toBe("success"));
    expect(logic.state.profileState?.profile?.userId).toBe(userId);
  });

  it("drops the load of the previous user", async () => {
    const { logic, requests, reports, otherUserId } = await openCard();
    logic.receiveInputs({ userId: otherUserId, cachedProfile: null });
    await vi.waitFor(() => expect(requests).toHaveLength(2));
    requests[1].resolve(profileResponse(otherUserId));
    await vi.waitFor(() => expect(logic.state.loadState).toBe("success"));
    requests[0].reject(new Error("profile failed"));
    await settled();
    expect(logic.state.loadState).toBe("success");
    expect(logic.state.profileState?.profile?.userId).toBe(otherUserId);
    expect(reports()).toEqual([]);
  });
});
