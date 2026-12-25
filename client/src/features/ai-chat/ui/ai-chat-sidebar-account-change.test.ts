import { describe, expect, it, vi } from "vitest";
import { checkAISubscriptionSetupIfMissing } from "@/features/ai-runtime/ui/provider-connection-required";
import type { MemexEditorRef } from "@/features/editor/types";
import {
  holdCloudCalls,
  runOnTestServer,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { AIChatLogic } from "./ai-chat-logic";
import { PROVIDER_CONNECTION } from "./test-fixtures/ai-chat-stream-lifecycle-fixtures";
import {
  setupChatAccounts,
  setupSidebarChatAccounts,
} from "./test-fixtures/ai-chat-accounts-app";

runOnTestServer();

// The server saves these posts without a check of the page by an AI provider.
const POST_URL = "https://x.com/BecomingCritter/status/2042103586167955910";
const LINKED_POST_URL =
  "https://x.com/BecomingCritter/status/2049510063183044888";
const SETTINGS_READ = "memex_get_current_user_settings";
const REPLY = "Private reply to the first account";
const DRAFT = "Private draft of the first account";
const ANSWER = "Private answer to the first account";

const document = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

/** Everything of the chat that the page can show. */
const shownIn = ({ state, plugins }: AIChatLogic) =>
  JSON.stringify([state, plugins.threadHistory.state.sections]);

/** The chat of the first account in the sidebar of an open web page. */
async function setup(options?: { withoutProvider: true }) {
  const app = await setupSidebarChatAccounts(POST_URL);
  // The preparation of each message logs how long it took.
  vi.spyOn(app.services.logger, "warn").mockReturnValue();
  if (options?.withoutProvider)
    app.server.answers.connections = { connections: [] };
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
  const chat = () => shownIn(logic);
  return {
    ...app,
    logic,
    typeDraft,
    historyTitles,
    chat,
  };
}

async function setupOpenThread() {
  const app = await setup();
  const { logic } = app;
  const threadId = await app.saveThread(app.first, REPLY);
  await logic.loadThread(threadId);
  app.typeDraft(DRAFT);
  logic.plugins.threadHistory.toggleSection("allChats");
  logic.toggleThreadHistorySidebar();
  await vi.waitFor(() => expect(app.historyTitles()).toContain(threadId));
  expect(app.chat()).toContain(REPLY);
  expect(app.chat()).toContain(DRAFT);
  return { ...app, threadId };
}

describe("the chat in the sidebar", { timeout: 30_000 }, () => {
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

  it("sends no message that waits for the AI provider as the next account", async () => {
    const app = await setup({ withoutProvider: true });
    const { logic, server } = app;
    await app.signIn(app.first);
    const providers = app.holdNext(SETTINGS_READ);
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
    const { globalLogic, holdNext, signIn, signOut, first } = await setup({
      withoutProvider: true,
    });
    await signIn(first);
    const settings = holdNext(SETTINGS_READ);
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
    const { logic, server } = app;
    const save = app.holdNext("save-content-entity");
    const sending = logic.sendMessage(1, {
      // The address in the text is saved first, and then the open page.
      queuedContent: document(`${DRAFT} ${LINKED_POST_URL}`),
      bypassClientActionGate: true,
    });
    await save.reached;

    await app.signIn(app.second);
    save.release();
    await sending;

    expect(server.runs).toEqual([]);
    expect(app.chat()).not.toContain(DRAFT);
    expect(logic.state.sendMessageError).toBeNull();
    const { rows } = await app.sql.query(
      "select content_id from public.user_content_entities where user_id = $1",
      [app.second.user.id],
    );
    expect(rows).toEqual([]);
  });
});

it.each(["save", "remove"])(
  "does not %s the OpenRouter key of the next account before the page shows it",
  async (action) => {
    const app = await setupChatAccounts();
    const logic = await app.openChat();
    const keys = holdCloudCalls(app.cloud, "manage-openrouter-key");
    const news = app.holdNext("memex_get_page_user_profile");
    void app.switchTo(app.second);
    await news.reached;
    expect(app.globalLogic.state.user?.id).toBe(app.first.user.id);

    const { modelSelection } = logic;
    modelSelection.setOpenRouterKeyDraft("key-of-the-first");
    await (
      action === "save"
        ? modelSelection.saveOpenRouterKeyAndLoadModels()
        : modelSelection.removeOpenRouterKey()
    ).catch(() => undefined);

    expect(keys.calls).toEqual([]);
    expect(logic.state.openRouterKeySaveState).toBe("error");
  },
  30_000,
);

it("writes no late answer into the chat of the next account", async () => {
  // A chat without a page saves nothing before the message goes to the provider.
  const app = await setupChatAccounts();
  vi.spyOn(app.services.logger, "warn").mockReturnValue();
  const { server } = app;
  const logic = await app.openChat();
  const chat = () => shownIn(logic);
  const sending = logic.sendMessage(1, {
    queuedContent: document(DRAFT),
    bypassClientActionGate: true,
  });
  await vi.waitFor(() => expect(server.runs).toHaveLength(1), 10_000);
  const [run] = server.runs;
  await run.write(ANSWER);
  await vi.waitFor(() => expect(chat()).toContain(ANSWER));

  await app.signIn(app.second);
  void run.write(" and its end").catch(() => undefined);
  await sending;
  await new Promise((resolve) => setTimeout(resolve, 50));

  for (const text of [ANSWER, DRAFT, "and its end"])
    expect(chat()).not.toContain(text);
  expect(JSON.stringify(app.globalLogic.state.contentEntities)).not.toContain(
    ANSWER,
  );
  // The server finishes the run for its owner.
  expect(run.request.userId).toBe(app.first.user.id);
  expect(server.requests).not.toContain("cancel");
}, 30_000);
