import { describe, expect, it, vi } from "vitest";
import type { MemexEditorRef } from "@/features/editor/types";
import { seedOwnNote } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { AIChatLogic } from "./ai-chat-logic";
import { setupChatAccounts } from "./test-fixtures/ai-chat-accounts-app";

const document = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});
const FIRST_PART = "First comes the iPod";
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

/** A chat with a run that has written its first part. */
async function setup() {
  const app = await setupChatAccounts();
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
    queuedContent: document("What does Steve Jobs show first?"),
    bypassClientActionGate: true,
  });
  await vi.waitFor(() => expect(app.server.runs).toHaveLength(1), 10_000);
  const [run] = app.server.runs;
  await run.write(FIRST_PART);
  await vi.waitFor(() =>
    expect(logic.state.streamingMarkdown).toBe(FIRST_PART),
  );
  const waitForLiveText = (chat: AIChatLogic, text: string) =>
    vi.waitFor(() =>
      expect(shownIn(chat)).toMatchObject({ live: text, isStreaming: true }),
    );
  /** Opens the other thread and comes back before the run ends. */
  const leaveAndReturn = async () => {
    await logic.loadThread(otherThreadId);
    await sending;
    await vi.waitFor(() => expect(run.connectionCount()).toBe(0));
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
    await run.write(SECOND_PART);
    await app.waitForLiveText(logic, FIRST_PART + SECOND_PART);
    await run.finish();

    await vi.waitFor(() =>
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
    await run.write(SECOND_PART);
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

    expect(run.execution.status).toBe("cancelled");
    await vi.waitFor(() =>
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

  it("keeps the reply after the return when the server refuses the stop", async () => {
    const app = await setup();
    const { logic, run } = app;
    await app.leaveAndReturn();
    await app.waitForLiveText(logic, FIRST_PART);
    app.server.refuseNext("cancel");

    await logic.stopStream({ preservePartialResponse: true });

    expect(logic.state.hasStopFailed).toBe(true);
    expect(run.connectionCount()).toBe(1);
    await run.write(SECOND_PART);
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

    await vi.waitFor(() =>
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
    await vi.waitFor(() => expect(run.connectionCount()).toBe(0));
    await run.write(SECOND_PART);
    await settle();

    expect(JSON.stringify(logic.state)).not.toContain(FIRST_PART);
    expect(run.execution.status).toBe("running");
  });

  it("ends the connection when the account changes", async () => {
    const app = await setup();
    const { logic, run } = app;
    await app.leaveAndReturn();
    await app.waitForLiveText(logic, FIRST_PART);

    await app.signIn(app.second);
    await vi.waitFor(() => expect(run.connectionCount()).toBe(0));
    await run.write(SECOND_PART);
    await settle();

    expect(JSON.stringify(logic.state)).not.toContain(FIRST_PART);
    expect(run.execution.status).toBe("running");
  });

  it("does not connect when the thread closes during the read of the run", async () => {
    const app = await setup();
    const { logic, run } = app;
    const read = app.server.holdNext(run.execution.id);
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
    const read = app.server.holdNext(run.execution.id);
    await app.leaveAndReturn();
    await read.reached;

    void logic.sendMessage(logic.state.messages.at(-1)!.id, {
      queuedContent: document("And after that?"),
      bypassClientActionGate: true,
    });
    await vi.waitFor(
      () => expect(app.server.runs[1]?.connectionCount()).toBe(1),
      10_000,
    );
    read.release();
    await settle();

    expect(run.connectionCount()).toBe(0);
    expect(logic.state.run?.id).toBe(app.server.runs[1].execution.id);
  });

  it("knows the sources of a run that another tab started", async () => {
    const app = await setup();
    const { run } = app;
    const { page } = await seedOwnNote(app);
    run.execution.request.sourcePackets = [
      {
        id: "source",
        type: "webpage",
        version: "1",
        digest: "",
        segments: [],
        metadata: { rootContentEntityId: page },
      },
    ];
    const otherTab = await app.openChat();
    const { state } = app.globalLogic;
    expect(state.contentEntities).not.toHaveProperty([page]);
    await otherTab.loadThread(run.threadId);

    await vi.waitFor(() =>
      expect(app.globalLogic.state.contentEntities).toHaveProperty([page]),
    );
  });

  it("keeps the text that the user types before the run connects", async () => {
    const app = await setup();
    const { logic, run } = app;
    const read = app.server.holdNext(run.execution.id);
    await app.leaveAndReturn();
    await read.reached;
    const draftId = app.typeDraft("Next question");

    read.release();
    await app.waitForLiveText(logic, FIRST_PART);

    expect(logic.state.messages.at(-1)).toEqual({
      id: draftId + 1,
      content: document("Next question"),
    });
  });

  it("loads a finished run without a connection", async () => {
    const app = await setup();
    const { logic, run } = app;
    await logic.loadThread(app.otherThreadId);
    await run.write(SECOND_PART);
    await run.finish();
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
    expect(app.server.requests).not.toContain(run.execution.id);
  });

  it("loads a run that waits for an approval without a connection", async () => {
    const app = await setup();
    const { logic, run } = app;
    run.execution.status = "waiting_for_approval";
    await app.leaveAndReturn();
    await vi.waitFor(() =>
      expect(app.server.requests).toContain(run.execution.id),
    );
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
    app.server.runs.length = 0;
    app.server.answers[run.execution.id] = { execution: null };
    await app.leaveAndReturn();

    await vi.waitFor(() =>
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
