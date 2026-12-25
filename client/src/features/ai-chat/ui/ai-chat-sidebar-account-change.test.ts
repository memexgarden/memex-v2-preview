import { describe, expect, it, vi } from "vitest";
import { checkAISubscriptionSetupIfMissing } from "@/features/ai-runtime/ui/provider-connection-required";
import type { MemexEditorRef } from "@/features/editor/types";
import { serveContentSaves } from "@/features/global-ui-state/ui/test-fixtures/content-save-server";
import { PROVIDER_CONNECTION } from "./test-fixtures/ai-chat-stream-lifecycle-fixtures";
import { setupSidebarChatAccounts } from "./test-fixtures/ai-chat-accounts-app";

const PAGE_URL = "https://en.wikipedia.org/wiki/Echidna";
const REPLY = "Private reply to the first account";
const DRAFT = "Private draft of the first account";
const ANSWER = "Private answer to the first account";

const document = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

/** The chat of the first account in the sidebar of an open web page. */
async function setup(options?: { withoutProvider: true }) {
  const app = await setupSidebarChatAccounts(PAGE_URL);
  // A message that is sent from the sidebar saves the open page first.
  const pages = serveContentSaves(app);
  app.cloud.setMockResponse("get-agent-reference-context", {
    sources: [],
    annotations: [],
    contentEntities: [],
  });
  // The preparation of each message logs how long it took.
  vi.spyOn(app.services.logger, "warn").mockReturnValue();
  if (options?.withoutProvider)
    app.server.answers.connections = { connections: [] };
  const threadId = await app.saveThread(app.first, REPLY);
  const logic = await app.openChat({
    signedOut: options?.withoutProvider,
  });
  const typeDraft = (text: string) => {
    const draft = logic.state.messages.at(-1)!;
    logic.handleMessageContentChanged(String(draft.id), document(text));
    app.globalLogic.registerEditor(logic.getEditorCacheId(String(draft.id)), {
      isReady: () => true,
      isEmpty: () => !JSON.stringify(logic.state.messages).includes(text),
      getEditorJSONState: () => logic.state.messages.at(-1)!.content,
    } as unknown as MemexEditorRef);
    return draft.id;
  };
  const historyTitles = () =>
    Object.values(logic.plugins.threadHistory.state.sections).flatMap(
      ({ threads }) => threads.map(({ id }) => id),
    );
  /** Everything of the chat that the sidebar can show. */
  const chat = () =>
    JSON.stringify([logic.state, logic.plugins.threadHistory.state.sections]);
  return {
    ...app,
    pages,
    logic,
    threadId,
    typeDraft,
    historyTitles,
    chat,
  };
}

async function setupOpenThread() {
  const app = await setup();
  const { logic, threadId } = app;
  await logic.loadThread(threadId);
  app.typeDraft(DRAFT);
  logic.plugins.threadHistory.toggleSection("allChats");
  logic.toggleThreadHistorySidebar();
  await vi.waitFor(() => expect(app.historyTitles()).toContain(threadId));
  expect(app.chat()).toContain(REPLY);
  expect(app.chat()).toContain(DRAFT);
  return app;
}

describe("the chat in the sidebar", { timeout: 10_000 }, () => {
  it.each(["another account signs in", "the account signs out"])(
    "drops the thread, the draft and the history when %s",
    async (change) => {
      const app = await setupOpenThread();
      const { logic, threadId } = app;

      if (change === "the account signs out") await app.signOut();
      else await app.signIn(app.second);

      for (const text of [REPLY, DRAFT, threadId])
        expect(app.chat()).not.toContain(text);
      expect(logic.state.threadId).toBeUndefined();
      expect(logic.state.messages).toHaveLength(1);
      expect(logic.getDraftTransferState().text).toBe("");
      expect(app.historyTitles()).toEqual([]);
    },
  );

  it("keeps the thread and the draft when the same account signs in again", async () => {
    const app = await setupOpenThread();
    const { state } = app.logic;

    await app.signIn(app.first);
    await app.globalLogic.refreshGlobalState({ force: true });

    expect(app.logic.state.messages).toBe(state.messages);
    expect(app.logic.state.threadId).toBe(app.threadId);
    expect(app.chat()).toContain(DRAFT);
    expect(app.historyTitles()).toContain(app.threadId);
  });

  it("writes no late answer into the chat of the next account", async () => {
    const app = await setup();
    const { logic, server } = app;
    const sending = logic.sendMessage(1, {
      queuedContent: document(DRAFT),
      bypassClientActionGate: true,
    });
    await vi.waitFor(() => expect(server.runs).toHaveLength(1), 5_000);
    const [run] = server.runs;
    await run.write(ANSWER);
    await vi.waitFor(() => expect(app.chat()).toContain(ANSWER));

    await app.signIn(app.second);
    void run.write(" and its end").catch(() => undefined);
    await sending;
    await new Promise((resolve) => setTimeout(resolve, 50));

    for (const text of [ANSWER, DRAFT, "and its end"])
      expect(app.chat()).not.toContain(text);
    expect(JSON.stringify(app.globalLogic.state.contentEntities)).not.toContain(
      ANSWER,
    );
    // The server finishes the run for its owner.
    expect(run.request.userId).toBe(app.first.user.id);
    expect(server.requests).not.toContain("cancel");
  });

  it("sends no message that waits for the AI provider as the next account", async () => {
    const app = await setup({ withoutProvider: true });
    const { logic, pages, server } = app;
    await app.signIn(app.first);
    const settingsRead = "get-current-user-settings";
    const reads = pages.calls.filter((name) => name === settingsRead).length;
    const providers = pages.holdRequest(settingsRead, reads + 1);
    const sending = logic.sendMessage(1, {
      queuedContent: document(DRAFT),
      bypassAuthGate: true,
      bypassClientActionGate: true,
    });
    await providers.reached;

    await app.signIn(app.second);
    server.answers.connections = { connections: [PROVIDER_CONNECTION] };
    providers.release();
    await sending;

    expect(server.runs).toEqual([]);
    expect(app.chat()).not.toContain(DRAFT);
    expect(logic.state.sendMessageError).toBeNull();
    expect(logic.state.isStreaming).toBe(false);
  });

  it("reports no failed check of the AI connection after a sign-out", async () => {
    const { globalLogic, pages, signIn, signOut, first } = await setup({
      withoutProvider: true,
    });
    await signIn(first);
    const settingsRead = "get-current-user-settings";
    const reads = pages.calls.filter((name) => name === settingsRead).length;
    const settings = pages.holdRequest(settingsRead, reads + 1);
    const emitDetached = vi.fn();
    const check = checkAISubscriptionSetupIfMissing(globalLogic, {
      emitErrorToast: { emitDetached },
    });
    await settings.reached;

    await signOut();
    settings.release();
    await check;

    expect(emitDetached).not.toHaveBeenCalled();
    expect(globalLogic.fullScreenOverlayStore.getSnapshot()).toBeNull();
  });

  it("sends no message that waits for the save of the page as the next account", async () => {
    const app = await setup();
    const { logic, pages, server } = app;
    const save = pages.holdRequest("save-content-entity");
    const sending = logic.sendMessage(1, {
      // The address in the text is saved first, and then the open page.
      queuedContent: document(`${DRAFT} https://memex.garden/pricing`),
      bypassClientActionGate: true,
    });
    await save.reached;

    await app.signIn(app.second);
    save.release();
    await sending;

    expect(server.runs).toEqual([]);
    expect(app.chat()).not.toContain(DRAFT);
    expect(logic.state.sendMessageError).toBeNull();
    expect(await pages.saved(app.second.user.id)).toEqual([]);
  });
});
