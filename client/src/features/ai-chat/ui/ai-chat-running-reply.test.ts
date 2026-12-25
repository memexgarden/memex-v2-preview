import { describe, expect, it, vi } from "vitest";
import { extractStoredReferenceIds } from "@app/common/features/core/utils/ai/reference-tokens";
import type { MemexEditorRef } from "@/features/editor/types";
import { buildReferenceRuntime } from "@/features/editor/utils/reference-utils";
import { answerOutside } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { AIChatLogic } from "./ai-chat-logic";
import { setupProviderRuntimeChat } from "./test-fixtures/ai-chat-accounts-app";
import { runOnProviderRuntime } from "./test-fixtures/ai-chat-provider-run";

runOnProviderRuntime();

const document = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});
/** The service and its database take longer than the default second. */
const waitFor = <Value>(check: () => Value | Promise<Value>) =>
  vi.waitFor(check, { timeout: 15_000 });
const FIRST_PART = "First comes the iPod";
const ARTICLE = `<html><head><title>Photosynthesis</title></head><body><article>
  <h1>Photosynthesis</h1>
  ${"<p>Plants make sugar from light, water and carbon dioxide in their leaves.</p>".repeat(12)}
</article></body></html>`;
const SECOND_PART = " and then the Mac.";

/** What the user sees of the conversation: the saved turns and the live text. */
const shownIn = ({ state }: AIChatLogic) => ({
  turns: state.messages.flatMap(({ llmMessage, error }) =>
    llmMessage || error
      ? [[llmMessage?.role, llmMessage?.content, error].filter(Boolean)]
      : [],
  ),
  live: state.streamingMarkdown,
  isStreaming: state.isStreaming,
});

type ChatApp = Awaited<ReturnType<typeof setupProviderRuntimeChat>>;

/**
 * Gives the saved page of a message with its saved blocks. The function of the
 * server reads a computed column, which the test database does not have.
 */
function giveSavedBlocks({ cloud, first, sql, storage }: ChatApp) {
  cloud.setMockResponse(
    "get-agent-reference-context",
    async ({ contentIds: [pageId] }: { contentIds: string[] }) => {
      const { rows } = await sql.query<{ id: string; text: string }>(
        `select id, metadata->>'quote' as text from public.content_entities
         where type = 'selector' order by metadata->'index'`,
      );
      const [page, ...blocks] =
        await storage.pageInteractions.getContentEntities(first.user.id, [
          pageId,
          ...rows.map(({ id }) => id),
        ]);
      const url = page.url!;
      const chunks = rows.map(({ id, text }) => ({
        contentEntityId: id,
        text,
        url,
      }));
      return {
        sources: [{ contentEntityId: pageId, title: "Plants", url, chunks }],
        annotations: [],
        contentEntities: [page, ...blocks],
      };
    },
  );
}

/** A chat with a run that has written its first part. */
async function setup({
  question = "What does Steve Jobs show first?",
  firstPart = FIRST_PART,
} = {}) {
  const app = await setupProviderRuntimeChat();
  giveSavedBlocks(app);
  // The preparation of each message logs how long it took.
  vi.spyOn(app.services.logger, "warn").mockReturnValue();
  const otherThreadId = await app.saveThread();
  const logic = await app.openChat();
  const reports: string[] = [];
  app.bgModules.errorHandling.events.listen((event) => {
    if (event.type === "captureError")
      reports.push(
        `${event.options?.context}: ${(event.error as Error).message}`,
      );
  });
  const sending = logic.sendMessage(1, {
    queuedContent: document(question),
    bypassClientActionGate: true,
  });
  await waitFor(() => expect(app.server.runs).toHaveLength(1));
  const [run] = app.server.runs;
  run.write(firstPart);
  await waitFor(() => expect(logic.state.streamingMarkdown).toBeTruthy());
  const waitForLiveText = (chat: AIChatLogic, text: string) =>
    waitFor(() =>
      expect(shownIn(chat)).toMatchObject({ live: text, isStreaming: true }),
    );
  /** Opens the other thread and comes back before the run ends. */
  const leaveAndReturn = async () => {
    await logic.loadThread(otherThreadId);
    await sending;
    await waitFor(() => expect(run.connectionCount()).toBe(0));
    await logic.loadThread(run.threadId);
  };
  /** Types into the composer of the open chat. */
  const typeDraft = (text: string) => {
    const draft = logic.state.messages.at(-1)!;
    app.globalLogic.registerEditor(logic.getEditorCacheId(String(draft.id)), {
      isReady: () => true,
      isEmpty: () => false,
      getEditorJSONState: () => document(text),
      setContent: () => undefined,
    } as unknown as MemexEditorRef);
    return draft.id;
  };
  return {
    ...app,
    logic,
    typeDraft,
    otherThreadId,
    reports,
    run,
    leaveAndReturn,
    waitForLiveText,
  };
}

/** Long enough for a connection that must not happen. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

describe("AIChatLogic running reply", { timeout: 60_000 }, () => {
  it("shows the live text and the end of a run after another thread was open", async () => {
    const app = await setup();
    const { logic, run, reports } = app;
    await app.leaveAndReturn();

    await app.waitForLiveText(logic, FIRST_PART);
    expect(run.connectionCount()).toBe(1);
    run.write(SECOND_PART);
    await app.waitForLiveText(logic, FIRST_PART + SECOND_PART);
    run.finish();

    await waitFor(() =>
      expect(shownIn(logic)).toEqual({
        turns: [
          ["user", "What does Steve Jobs show first?"],
          ["assistant", FIRST_PART + SECOND_PART],
        ],
        live: null,
        isStreaming: false,
      }),
    );
    expect(app.server.runs).toHaveLength(1);
    expect(reports).toEqual([]);
  });

  it("shows a run that another tab started", async () => {
    const app = await setup();
    const { run } = app;
    const otherTab = await app.openChat();
    await otherTab.loadThread(run.threadId);

    await app.waitForLiveText(otherTab, FIRST_PART);
    run.write(SECOND_PART);
    await app.waitForLiveText(otherTab, FIRST_PART + SECOND_PART);
    // One for each tab.
    expect(run.connectionCount()).toBe(2);
    expect(app.server.runs).toHaveLength(1);
  });

  it("stops the run after the return", async () => {
    const app = await setup();
    const { logic, run } = app;
    await app.leaveAndReturn();
    await app.waitForLiveText(logic, FIRST_PART);

    await logic.stopStream({ preservePartialResponse: true });

    await waitFor(async () => expect(await run.status()).toBe("cancelled"));
    await waitFor(() =>
      expect(shownIn(logic)).toEqual({
        turns: [
          ["user", "What does Steve Jobs show first?"],
          ["assistant", FIRST_PART],
          ["assistant", "Response stopped"],
        ],
        live: null,
        isStreaming: false,
      }),
    );
  });

  it("shows that the reply was stopped when another tab stops it", async () => {
    const app = await setup();
    const { logic, run } = app;
    const otherTab = await app.openChat();
    await otherTab.loadThread(run.threadId);
    await app.waitForLiveText(otherTab, FIRST_PART);

    await logic.stopStream({ preservePartialResponse: true });

    await waitFor(() =>
      expect(shownIn(otherTab)).toEqual({
        turns: [
          ["user", "What does Steve Jobs show first?"],
          ["assistant", FIRST_PART],
          ["assistant", "Response stopped"],
        ],
        live: null,
        isStreaming: false,
      }),
    );
    expect(app.reports).toEqual([]);
    expect(app.server.requests.filter((path) => path === "cancel")).toEqual([
      "cancel",
    ]);
  });

  it("keeps the reply after the return when the server refuses the stop", async () => {
    const app = await setup();
    const { logic, run } = app;
    await app.leaveAndReturn();
    await app.waitForLiveText(logic, FIRST_PART);
    app.server.refuseNext("cancel");

    await logic.stopStream({ preservePartialResponse: true });

    expect(logic.state.hasStopFailed).toBe(true);
    expect(run.connectionCount()).toBe(1);
    run.write(SECOND_PART);
    await app.waitForLiveText(logic, FIRST_PART + SECOND_PART);
  });

  it("puts a message into the run after the return", async () => {
    const app = await setup();
    const { logic, run } = app;
    await app.leaveAndReturn();
    await app.waitForLiveText(logic, FIRST_PART);
    expect(logic.state.activeRunSupportsSteering).toBe(true);
    const draftId = app.typeDraft("Be brief");

    logic.followUpQueue.sendFollowUpWhileRunning(draftId, false);

    await waitFor(() =>
      expect(Object.values(logic.state.steeredMessagesByMessageId)).toEqual([
        [expect.objectContaining({ text: "Be brief" })],
      ]),
    );
    expect(app.server.runs).toEqual([run]);
  });

  it("ends the connection when the thread closes again", async () => {
    const app = await setup();
    const { logic, run } = app;
    await app.leaveAndReturn();
    await app.waitForLiveText(logic, FIRST_PART);

    await logic.loadThread(app.otherThreadId);
    await waitFor(() => expect(run.connectionCount()).toBe(0));
    run.write(SECOND_PART);
    await settle();

    expect(JSON.stringify(logic.state)).not.toContain(FIRST_PART);
    expect(await run.status()).toBe("running");
  });

  it("ends the connection when the account changes", async () => {
    const app = await setup();
    const { logic, run } = app;
    await app.leaveAndReturn();
    await app.waitForLiveText(logic, FIRST_PART);

    await app.signIn(app.second);
    await waitFor(() => expect(run.connectionCount()).toBe(0));
    run.write(SECOND_PART);
    await settle();

    expect(JSON.stringify(logic.state)).not.toContain(FIRST_PART);
    expect(await run.status()).toBe("running");
  });

  it("does not connect when the thread closes during the read of the run", async () => {
    const app = await setup();
    const { logic, run } = app;
    const read = app.server.holdNext(run.executionId);
    await app.leaveAndReturn();
    await read.reached;

    await logic.loadThread(app.otherThreadId);
    read.release();
    await settle();

    expect(run.connectionCount()).toBe(0);
    expect(logic.state).toMatchObject({
      threadId: app.otherThreadId,
      isStreaming: false,
    });
    expect(app.reports).toEqual([]);
  });

  it("does not replace a message that is sent during the read of the run", async () => {
    const app = await setup();
    const { logic, run } = app;
    const read = app.server.holdNext(run.executionId);
    await app.leaveAndReturn();
    await read.reached;

    app.server.requests.length = 0;
    void logic.sendMessage(logic.state.messages.at(-1)!.id, {
      queuedContent: document("And after that?"),
      bypassClientActionGate: true,
    });
    await waitFor(() => expect(app.server.requests).toContain("executions"));
    read.release();
    await settle();

    // The server starts the message after the reply that runs.
    expect(run.connectionCount()).toBe(0);
    run.finish();
    await waitFor(() => expect(app.server.runs[1]?.connectionCount()).toBe(1));
    expect(logic.state.run?.id).toBe(app.server.runs[1].executionId);
  });

  it("links the sources of a run that another tab started", async () => {
    const url = `https://example.com/${crypto.randomUUID()}`;
    await answerOutside({ address: url, body: ARTICLE });
    const app = await setup({
      question: `What does ${url} say?`,
      firstPart: "Plants make sugar.{{ref-1}}",
    });
    const { logic, run } = app;
    const sent = logic.state.streamingMarkdown;
    const [contentId] = extractStoredReferenceIds(sent ?? "");
    // The next page view has only what it loads itself.
    app.globalLogic.replaceContentEntityCache({});
    const otherTab = await app.openChat();
    await otherTab.loadThread(run.threadId);

    await waitFor(() => expect(otherTab.state.streamingMarkdown).toBe(sent));
    const { attrs } = buildReferenceRuntime(
      { contentId },
      "assistant",
      app.globalLogic,
      app.uiServices.runtimeConfig,
      "settled",
    );
    expect(attrs).toMatchObject({ contentId, isError: false });
    run.finish();

    await waitFor(() => expect(otherTab.state.isStreaming).toBe(false));
    const reply = otherTab.state.messages.at(-2)?.content;
    expect(reply?.content?.[0].content?.at(-1)).toMatchObject({
      type: "memex-inline-reference",
      attrs: { contentId, isError: false },
    });
  });

  it("keeps the text that the user types before the run connects", async () => {
    const app = await setup();
    const { logic, run } = app;
    const read = app.server.holdNext(run.executionId);
    await app.leaveAndReturn();
    await read.reached;
    const draftId = app.typeDraft("Next question");

    read.release();
    await app.waitForLiveText(logic, FIRST_PART);

    // The editor of the draft stays, with its text and the focus.
    expect(logic.state.messages.at(-1)?.id).toBe(draftId);
  });

  it("loads a finished run without a connection", async () => {
    const app = await setup();
    const { logic, run } = app;
    await logic.loadThread(app.otherThreadId);
    run.write(SECOND_PART);
    run.finish();
    await waitFor(async () => expect(await run.status()).toBe("completed"));
    app.server.requests.length = 0;

    await logic.loadThread(run.threadId);
    await settle();

    expect(shownIn(logic)).toEqual({
      turns: [
        ["user", "What does Steve Jobs show first?"],
        ["assistant", FIRST_PART + SECOND_PART],
      ],
      live: null,
      isStreaming: false,
    });
    expect(app.server.requests).not.toContain("stream");
    expect(app.server.requests).not.toContain(run.executionId);
  });

  it("loads a run that waits for an approval without a connection", async () => {
    const app = await setup();
    const { logic, run } = app;
    run.requestApproval();
    await waitFor(async () =>
      expect(await run.status()).toBe("waiting_for_approval"),
    );
    await app.leaveAndReturn();
    await waitFor(() => expect(app.server.requests).toContain(run.executionId));
    await settle();

    expect(run.connectionCount()).toBe(0);
    expect(shownIn(logic)).toEqual({
      turns: [["user", "What does Steve Jobs show first?"]],
      live: null,
      isStreaming: false,
    });
  });

  it("shows the stored thread and reports when the run cannot be read", async () => {
    const app = await setup();
    const { logic, run } = app;
    app.server.answers[run.executionId] = { execution: null };
    await app.leaveAndReturn();

    await waitFor(() =>
      expect(app.reports).toEqual([
        expect.stringContaining(
          "AI chat could not connect to a running reply: ",
        ),
      ]),
    );
    expect(logic.state.threadLoadState).toBe("success");
    expect(shownIn(logic)).toMatchObject({ live: null, isStreaming: false });
  });
});
