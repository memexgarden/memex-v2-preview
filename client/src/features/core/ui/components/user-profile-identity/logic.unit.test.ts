import { expect, it, onTestFinished, vi } from "vitest";
import type { PublicUserProfile } from "@app/common/features/users/handlers/types";
import { UserProfileIdentityLogic } from "./logic";

const profile = (name: string): PublicUserProfile => ({
  userId: name.toLowerCase(),
  name,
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
});

/** A profile card whose profile requests end when the test says so. */
async function openCard() {
  const requests: (PromiseWithResolvers<PublicUserProfile | null> & {
    userId: string;
  })[] = [];
  const emitDetached = vi.fn();
  const inputs = {
    userId: "ada",
    enablePopup: true,
    cachedProfile: null,
    requestProfile: (userId: string) => {
      const request = {
        ...Promise.withResolvers<PublicUserProfile | null>(),
        userId,
      };
      requests.push(request);
      return request.promise;
    },
  };
  const logic = new UserProfileIdentityLogic({
    bgModules: { errorHandling: { events: { emitDetached } } } as never,
    initialInputs: inputs,
  });
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  return {
    logic,
    requests,
    emitDetached,
    showUser: (userId: string) => logic.receiveInputs({ ...inputs, userId }),
  };
}

it("shows the profile of the person that the card shows now", async () => {
  const { logic, requests, emitDetached, showUser } = await openCard();
  const first = logic.open();
  showUser("grace");
  await first;
  const second = logic.open();
  requests[1].resolve(profile("Grace"));
  await second;
  requests[0].reject(new Error("offline"));
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(requests.map(({ userId }) => userId)).toEqual(["ada", "grace"]);
  expect(logic.state).toMatchObject({
    loadProfileState: "success",
    loadProfileError: null,
    loadedProfileUserId: "grace",
    loadedProfile: { name: "Grace" },
  });
  expect(emitDetached).not.toHaveBeenCalled();
});

it("reports a failed profile once and asks again when the card opens again", async () => {
  const { logic, requests, emitDetached } = await openCard();
  const failed = logic.open();
  requests[0].reject(new Error("offline"));
  await failed;
  expect(logic.state).toMatchObject({
    loadProfileState: "error",
    loadProfileError: "offline",
    loadedProfile: null,
  });
  expect(emitDetached).toHaveBeenCalledOnce();

  const retry = logic.open();
  requests[1].resolve(profile("Ada"));
  await retry;
  expect(logic.state).toMatchObject({
    loadProfileState: "success",
    loadProfileError: null,
    loadedProfile: { name: "Ada" },
  });
});
