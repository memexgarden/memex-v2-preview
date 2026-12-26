import { expect, it, vi } from "vitest";
import type { XSyncStatus } from "@app/common/features/x-sync/types";
import {
  TwitterInteractionLogic,
  type TwitterInteractionLogicDependencies,
} from "./logic";

const TWEET_URL = "https://x.com/memex/status/11";

it("saves a bookmark on X itself only while X sync does not", async () => {
  const saveTweetFromFeed = vi.fn(async () => ({}));
  const logic = new TwitterInteractionLogic({
    isOnboardingTwitterUrl: () => false,
    readUser: () => ({ id: "user-1" }),
    bgModules: {
      auth: {
        getCachedCurrentUser: async () => ({
          id: "user-1",
          settings: {
            xIntegration: {
              config: { enabled: true, enabledSaveTypes: ["bookmark"] },
            },
          },
        }),
      },
      pageInteractions: { saveTweetFromFeed },
    },
  } as unknown as TwitterInteractionLogicDependencies);
  const bookmark = (enabled: boolean) =>
    logic.saveTweetViaInteraction({
      url: TWEET_URL,
      saveType: "bookmark",
      xSyncStatus: {
        state: "loaded",
        userId: "user-1",
        status: { connected: true, enabled } as XSyncStatus,
      },
    });

  await bookmark(true);
  expect(saveTweetFromFeed).not.toHaveBeenCalled();

  await bookmark(false);
  expect(saveTweetFromFeed).toHaveBeenCalledWith({
    url: TWEET_URL,
    saveType: "bookmark",
  });
});
