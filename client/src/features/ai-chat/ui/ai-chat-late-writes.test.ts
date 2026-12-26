import { describe, expect, it, vi } from "vitest";
import { AI_CHAT_AUTO_MODEL_ID } from "@app/common/features/ai-chat/types";
import { holdCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  OTHER_MODEL,
  setupChatAccounts,
} from "./test-fixtures/ai-chat-accounts-app";

/** Real settings and search background modules on the in-process database. */
async function setup() {
  const app = await setupChatAccounts();
  const threadId = await app.saveThread();
  const logic = await app.openChat();
  const links = holdCloudCalls<{ contentId: string }>(
    app.cloud,
    "ensure-shared-library-entry-link",
  );
  const copyText = vi
    .spyOn(app.uiServices.clipboard, "copyText")
    .mockResolvedValue(undefined);
  const reports: string[] = [];
  app.bgModules.errorHandling.events.listen((event) => {
    if (event.type === "captureError")
      reports.push(
        `${event.options?.context}: ${(event.error as Error).message}`,
      );
  });
  return {
    logic,
    links,
    reports,
    threadId,
    copiedTexts: () => copyText.mock.calls.map(([text]) => text),
    storedConfig: () => app.storedChatConfig(app.first.user.id),
    /** Holds the first request of the next save, which comes before its write. */
    holdNextSave: () => {
      app.storage.user.clearUserCache();
      return app.holdNext("user_profiles");
    },
  };
}

describe("AIChatLogic settings saves", { timeout: 30_000 }, () => {
  it("stores a new model choice and the speed that waits behind it", async () => {
    const { logic, holdNextSave, storedConfig } = await setup();
    const save = holdNextSave();

    const modelSave = logic.modelSelection.selectModel(AI_CHAT_AUTO_MODEL_ID);
    await save.reached;
    const speedSave = logic.modelSelection.setSelectedSpeed("fast");
    save.release();
    await Promise.all([modelSave, speedSave]);

    expect(await storedConfig()).toMatchObject({
      selectedModelSource: { type: "openrouter" },
      selectedSpeed: "fast",
    });
  });

  it("stores the newer model choice when the save of the older one fails", async () => {
    const { logic, holdNextSave, storedConfig } = await setup();
    await logic.modelSelection.refreshSelectedModelMetadata("codex");
    const save = holdNextSave();

    const olderChoice = logic.modelSelection.selectModel(
      `provider-runtime:codex:${OTHER_MODEL.id}`,
    );
    await save.reached;
    const newerChoice = logic.modelSelection.selectModel(AI_CHAT_AUTO_MODEL_ID);
    save.fail(new Error("The database is offline"));
    await Promise.all([olderChoice, newerChoice]);

    const source = { type: "openrouter" };
    expect(await storedConfig()).toMatchObject({ selectedModelSource: source });
    expect(logic.state.selectedModelSource).toEqual(source);
  });
});

describe("AIChatLogic late share links", { timeout: 30_000 }, () => {
  it("copies the link of its own thread when a new chat opens first", async () => {
    const { logic, links, threadId, copiedTexts } = await setup();
    await logic.loadThread(threadId);

    logic.createSharedThreadLink();
    const { input, reply } = await links.next();
    await logic.createNewThread();
    reply.resolve({ contentId: input.contentId, publicToken: "late-token" });

    await vi.waitFor(() =>
      expect(copiedTexts()).toEqual([
        logic.buildPublicSharedThreadUrl("late-token", threadId),
      ]),
    );
    expect(logic.state.shareUrl).toBeUndefined();
    expect(logic.state.sharedThreadLinks).toEqual([]);
  });

  it("reports a failed link of a thread that is no longer open", async () => {
    const { logic, links, reports, threadId } = await setup();
    await logic.loadThread(threadId);

    logic.createSharedThreadLink();
    const { reply } = await links.next();
    await logic.createNewThread();
    reports.length = 0;
    reply.reject(new Error("Sharing is off"));

    await vi.waitFor(() =>
      expect(reports).toEqual([
        "AI chat share link creation failed: Sharing is off",
      ]),
    );
    expect(logic.state.shareCreationError).toBeNull();
  });

  it("finishes the link when the chat closes", async () => {
    const { logic, links, threadId, copiedTexts } = await setup();
    await logic.loadThread(threadId);

    logic.createSharedThreadLink();
    const { reply } = await links.next();
    await logic.cleanup();
    reply.resolve({ contentId: threadId, publicToken: "late-token" });

    await vi.waitFor(() =>
      expect(copiedTexts()).toEqual([
        logic.buildPublicSharedThreadUrl("late-token", threadId),
      ]),
    );
  });
});
