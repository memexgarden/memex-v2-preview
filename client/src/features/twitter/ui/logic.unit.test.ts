import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { expect, it, vi } from "vitest";
import { TwitterInteractionLogic } from "./logic";

const LIKE = {
  url: "https://x.com/memex/status/11",
  saveType: "like",
} as const;

function setup(save: () => Promise<unknown>) {
  const shown: unknown[] = [];
  const reported: unknown[] = [];
  const saveTweetFromFeed = vi.fn(save);
  const logic = new TwitterInteractionLogic({
    isOnboardingTwitterUrl: () => true,
    bgModules: {
      auth: { getCachedCurrentUser: async () => null },
      pageInteractions: { saveTweetFromFeed },
      errorHandling: {
        events: { emitDetached: (event: unknown) => reported.push(event) },
      },
    },
  } as unknown as ConstructorParameters<typeof TwitterInteractionLogic>[0]);
  const events = new EventEmitter<ExtUIEvent>();
  events.listen((event) => {
    shown.push("status" in event ? event.status : event.type);
  });
  logic.attachEvents(events);
  return { logic, shown, reported, saveTweetFromFeed };
}

it("saves a liked post one time and completes the onboarding step", async () => {
  const { logic, shown, reported, saveTweetFromFeed } = setup(async () => ({
    processingRequestId: "request-1",
  }));

  await logic.saveTweetViaInteraction(LIKE);

  expect(saveTweetFromFeed.mock.calls).toEqual([[LIKE]]);
  expect(shown).toEqual(["saving", "success", "onboarding_completeSubsteps"]);
  expect(reported).toEqual([]);
});

it("reports a save once that fails after the stop", async () => {
  const save = Promise.withResolvers<unknown>();
  const { logic, shown, reported } = setup(() => save.promise);
  await logic.initialize();
  const saving = logic.saveTweetViaInteraction(LIKE);
  await vi.waitFor(() => expect(shown).toEqual(["saving"]));
  await logic.cleanup();
  const error = new Error("offline");

  save.reject(error);

  await expect(saving).rejects.toBe(error);
  expect(shown).toEqual(["saving", "error", "showError"]);
  expect(reported).toEqual([
    {
      type: "captureError",
      error,
      options: { context: "save-tweet-via-interaction", errorClass: "red" },
    },
  ]);
});
