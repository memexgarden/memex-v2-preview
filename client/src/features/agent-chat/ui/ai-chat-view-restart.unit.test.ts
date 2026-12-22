// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { OpenRouterModelSummary } from "@app/common/features/ai-chat/types";
import type { SharedLibraryEntryLinkListItem } from "@app/common/features/sharing/types";
import { createChatStreamSession } from "./chat-stream-lifecycle";
import { isActiveStreamSession } from "./ai-chat-stream-sessions";
import { setupChatStreamLifecycleTest } from "./test-fixtures/ai-chat-stream-lifecycle-harness";
import { STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID } from "./test-fixtures/steve-jobs-d-conference-localhost-copy";

const THREAD_ID = STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID;

const CATALOG_MODEL: OpenRouterModelSummary = {
  id: "anthropic/claude-sonnet-4.5",
  name: "Anthropic: Claude Sonnet 4.5",
  inputPricePerMillion: 3,
  outputPricePerMillion: 15,
  supportsTools: true,
};

const SHARED_LINK: SharedLibraryEntryLinkListItem = {
  sharedResourceId: "shared-resource-1",
  accessMode: "public_link",
  libraryEntryId: "library-entry-1",
  contentId: THREAD_ID,
  contentType: "chatThread",
  createdAt: "2026-01-01T00:00:00.000Z",
  publicToken: "public-token-1",
};

describe("AIChatLogic after the chat opens again", () => {
  it("loads the thread, the models and the shared links", async () => {
    const test = await setupChatStreamLifecycleTest({
      fetchOpenRouterModels: async () => [CATALOG_MODEL],
      sharedLinks: { list: async () => [SHARED_LINK] },
    });
    onTestFinished(test.dispose);
    const { logic } = test;
    await logic.cleanup();
    await logic.initialize();

    await logic.loadThread(THREAD_ID);
    // The picker's Refresh of the OpenRouter rail reloads the catalog.
    await logic.modelSelection.refreshSelectedModelMetadata("openrouter");
    await vi.waitFor(
      () => expect(logic.state.availableModelsLoadState).not.toBe("running"),
      { timeout: 5000 },
    );
    logic.openShareDropdown();
    await vi.waitFor(() =>
      expect(logic.state.sharedThreadLinksLoadState).not.toBe("running"),
    );

    expect({
      threadLoadState: logic.state.threadLoadState,
      threadId: logic.state.threadId === THREAD_ID,
      modelsLoadState: logic.state.availableModelsLoadState,
      modelIds: logic.state.availableModels.map((model) => model.id),
      linksLoadState: logic.state.sharedThreadLinksLoadState,
      linkTokens: logic.state.sharedThreadLinks.map((link) => link.publicToken),
    }).toMatchInlineSnapshot(`
      {
        "linkTokens": [
          "public-token-1",
        ],
        "linksLoadState": "success",
        "modelIds": [
          "anthropic/claude-sonnet-4.5",
        ],
        "modelsLoadState": "success",
        "threadId": true,
        "threadLoadState": "success",
      }
    `);
  });
});

describe("isActiveStreamSession", () => {
  it("accepts only a session that the current open of the chat started", () => {
    const earlierOpen = new AbortController();
    earlierOpen.abort();
    const currentOpen = new AbortController();
    const check = (ownerViewSignal: AbortSignal) => {
      const session = createChatStreamSession({
        requestId: 1,
        threadId: THREAD_ID,
        ownerViewSignal,
        isConversationRestart: false,
      });
      // The check reads only these members of the context.
      const ctx = {
        fields: { activeStreamSession: session, latestStreamRequestId: 1 },
        getState: () => ({ threadId: THREAD_ID }),
        getSignal: () => currentOpen.signal,
      } as unknown as Parameters<typeof isActiveStreamSession>[0];
      return isActiveStreamSession(ctx, session);
    };

    expect({
      earlierOpen: check(earlierOpen.signal),
      currentOpen: check(currentOpen.signal),
    }).toEqual({ earlierOpen: false, currentOpen: true });
  });
});
