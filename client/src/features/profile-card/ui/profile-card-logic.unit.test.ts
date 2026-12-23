// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ProfileCardLogic,
  type ProfileCardLogicDeps,
} from "./profile-card-logic";

afterEach(() => {
  vi.useRealTimers();
});

async function openCard() {
  vi.useFakeTimers();
  const profile = Promise.withResolvers<never>();
  const emitDetached = vi.fn();
  const logic = new ProfileCardLogic({
    globalLogic: { loadPublicUserProfileById: () => profile.promise },
    errorHandling: { events: { emitDetached } },
    initialInputs: { userId: "user-1", cachedProfile: null },
  } as unknown as ProfileCardLogicDeps & {
    initialInputs: { userId: string; cachedProfile: null };
  });
  await logic.initialize();
  logic.scheduleOpen();
  await vi.advanceTimersByTimeAsync(300);
  expect(logic.state.loadState).toBe("running");
  return { logic, profile, emitDetached };
}

describe("ProfileCardLogic failed profile load", () => {
  it("shows and reports the failure while the card is mounted", async () => {
    const { logic, profile, emitDetached } = await openCard();
    profile.reject(new Error("profile failed"));
    await vi.advanceTimersByTimeAsync(0);
    expect(logic.state.loadError).toBe("profile failed");
    expect(emitDetached).toHaveBeenCalledTimes(1);
    await logic.cleanup();
  });

  it("reports nothing after the card unmounts", async () => {
    const { logic, profile, emitDetached } = await openCard();
    await logic.cleanup();
    profile.reject(new Error("profile failed"));
    await vi.advanceTimersByTimeAsync(0);
    expect(emitDetached).not.toHaveBeenCalled();
  });
});
