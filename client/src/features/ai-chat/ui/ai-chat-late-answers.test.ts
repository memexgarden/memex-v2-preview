import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { MemexEditorRef } from "@/features/editor/types";
import { holdCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { setupChatAccounts } from "./test-fixtures/ai-chat-accounts-app";

async function setup() {
  const app = await setupChatAccounts();
  const threadId = await app.saveThread();
  const nextThreadId = await app.saveThread(app.first, "Another interview.");
  const logic = await app.openChat();
  await logic.loadThread(threadId);
  const reply = logic.state.messages.find(
    (message) => message.llmMessage?.role === "assistant",
  );
  if (!reply) throw new Error("Expected a reply");
  return { ...app, logic, nextThreadId, reply };
}

describe("AIChatLogic late answers", { timeout: 30_000 }, () => {
  it("puts no quote in the draft of the thread that opens during the wait", async () => {
    const { globalLogic, logic, nextThreadId, reply } = await setup();
    const quoting = logic.quoteAssistantMessage(reply.id, "Steve Jobs");
    await logic.loadThread(nextThreadId);
    const calls: string[] = [];
    const record = (name: string) => () => {
      calls.push(name);
    };
    const draft = logic.state.messages.at(-1)!;
    globalLogic.registerEditor(logic.getEditorCacheId(String(draft.id)), {
      isReady: () => true,
      isEmpty: () => true,
      addMention: record("addMention"),
      appendStructuredContent: record("appendStructuredContent"),
      focusEndWithoutHostScroll: record("focusEndWithoutHostScroll"),
    } as unknown as MemexEditorRef);
    await quoting;

    expect(calls).toEqual([]);
  });

  it("keeps the note of the open thread when a note of an earlier thread fails", async () => {
    const { globalLogic, logic, nextThreadId, reply } = await setup();
    const saves: PromiseWithResolvers<undefined>[] = [];
    vi.spyOn(globalLogic, "saveNoteToPage").mockImplementation(() => {
      const save = Promise.withResolvers<undefined>();
      saves.push(save);
      return save.promise;
    });
    const unhandled: unknown[] = [];
    const record = (error: unknown) => unhandled.push(error);
    process.on("unhandledRejection", record);
    onTestFinished(() => {
      process.off("unhandledRejection", record);
    });

    logic.openOrCreateResponseNote(reply.id, false);
    await logic.loadThread(nextThreadId);
    logic.openOrCreateResponseNote(reply.id, false);
    const note = logic.state.responseNotesByMessageId[reply.id];
    saves[0].reject(new Error("Notes are offline"));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(note?.targetContentId).toBe(nextThreadId);
    expect(logic.state.responseNotesByMessageId).toEqual({ [reply.id]: note });
    expect(unhandled).toEqual([]);
  });

  it.each(["save", "removal"])(
    "shows the next account no result of a key %s",
    async (action) => {
      const { cloud, logic, second, signIn } = await setup();
      const answers = holdCloudCalls(cloud, "manage-openrouter-key");
      const { modelSelection } = logic;
      modelSelection.setOpenRouterKeyDraft("key of the first account");
      const change =
        action === "save"
          ? modelSelection.saveOpenRouterKeyAndLoadModels()
          : modelSelection.removeOpenRouterKey();
      const { reply } = await answers.next();
      await signIn(second);
      expect(logic.state.openRouterKeyDraft).toBe("");
      modelSelection.setOpenRouterKeyDraft("key of the second account");
      reply.reject(new Error("The key is not valid"));
      await change;

      expect(logic.state).toMatchObject({
        openRouterKeyDraft: "key of the second account",
        openRouterKeyMutationResult: null,
        openRouterKeySaveError: null,
        openRouterKeySaveState: "pristine",
        availableModelsLoadError: null,
      });
    },
  );
});
