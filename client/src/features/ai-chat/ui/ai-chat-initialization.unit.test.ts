// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { InitializationCancelledError } from "@app/common/features/core/logic/logic";
import type { JSONContent } from "@tiptap/core";
import type { MemexEditorRef } from "@/features/editor/types";
import type { PromptTemplate } from "@app/common/features/prompt-templates/storage/types";
import { getTextContent } from "./chat-message-helpers";
import { buildReferenceRuntime } from "@/features/editor/utils/reference-utils";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import type { AIChatLogicProps, AIChatState } from "./ai-chat-logic-types";
import {
  STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID,
  steveJobsDConferenceLocalhostYoutubeEntity,
} from "./test-fixtures/steve-jobs-d-conference-localhost-copy";
import { buildPersistedSteveJobsThread } from "./test-fixtures/ai-chat-stream-lifecycle-fixtures";
import { setupChatStreamLifecycleTest } from "./test-fixtures/ai-chat-stream-lifecycle-harness";

const THREAD_ID = STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID;

const doc = (text: string): JSONContent => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

async function setup(
  options?: Parameters<typeof setupChatStreamLifecycleTest>[0],
) {
  const test = await setupChatStreamLifecycleTest(options);
  onTestFinished(test.dispose);
  return test;
}

function threadEntities(ownerUserId?: string) {
  const thread = buildPersistedSteveJobsThread();
  return [
    ownerUserId ? { ...thread, user_id: ownerUserId } : thread,
    steveJobsDConferenceLocalhostYoutubeEntity,
  ];
}

function threadState(state: Readonly<AIChatState>) {
  return {
    threadId: state.threadId === THREAD_ID ? "stored thread" : "other thread",
    threadLoadState: state.threadLoadState,
    messageRoles: state.messages.map(
      (message) => message.llmMessage?.role ?? "draft",
    ),
    isHistoryOnlyThread: state.isHistoryOnlyThread,
  };
}

function inputs(
  test: Awaited<ReturnType<typeof setup>>,
  changes: Partial<AIChatLogicProps>,
): AIChatLogicProps {
  return {
    events: test.globalLogic.events,
    uiCapabilities: createAppUICapabilities(),
    buildReferenceRuntime,
    displayContext: "dashboard",
    hasUser: true,
    hasAuthSession: true,
    ...changes,
  };
}

describe("AIChatLogic initialization", () => {
  it("shows the shared thread entities from the initial inputs", async () => {
    const { logic, getThreadCalls } = await setup({
      initialInputs: { sharedThreadEntities: threadEntities(), readOnly: true },
    });

    expect(getThreadCalls).toEqual([]);
    expect(threadState(logic.state)).toMatchInlineSnapshot(`
      {
        "isHistoryOnlyThread": false,
        "messageRoles": [
          "user",
          "assistant",
        ],
        "threadId": "stored thread",
        "threadLoadState": "success",
      }
    `);
  });

  it("shows and reports a shared payload missing its chat thread", async () => {
    const { logic, capturedErrors } = await setup({
      initialInputs: {
        sharedThreadEntities: [steveJobsDConferenceLocalhostYoutubeEntity],
        readOnly: true,
      },
    });
    expect(logic.state).toMatchObject({
      initializeState: "error",
      loadState: "error",
      threadLoadState: "error",
      threadLoadError: "Shared chat thread payload did not include a thread",
    });
    await expect
      .poll(() => capturedErrors)
      .toContainEqual(
        expect.objectContaining({
          type: "captureError",
          options: { context: "Initialize AI chat", errorClass: "red" },
        }),
      );
  });

  it("closes during initialization and ignores the old thread failure on restart", async () => {
    const started = Promise.withResolvers<void>();
    const read = Promise.withResolvers<never>();
    const test = await setup({
      initialInputs: { disableThreadBootstrap: true },
      getThread: async () => {
        if (test.getThreadCalls.length > 1) return threadEntities();
        started.resolve();
        return read.promise;
      },
    });
    const { logic } = test;
    logic.receiveInputs(inputs(test, { agentSessionId: THREAD_ID }));
    await logic.cleanup();
    const opening = expect(logic.initialize()).rejects.toBeInstanceOf(
      InitializationCancelledError,
    );
    await started.promise;
    await logic.cleanup();
    await opening;
    await logic.initialize();
    read.reject(new Error("Previous thread read failed"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(logic.state).toMatchObject({
      initializeState: "success",
      threadLoadState: "success",
      threadLoadError: null,
    });
    expect(test.capturedErrors).toEqual([]);
  });

  it("does not load a thread when the inputs disable the bootstrap", async () => {
    const { logic, getThreadCalls } = await setup({
      initialInputs: { disableThreadBootstrap: true },
    });

    expect(getThreadCalls).toEqual([]);
    expect({
      loadState: logic.state.loadState,
      threadLoadState: logic.state.threadLoadState,
    }).toMatchInlineSnapshot(`
      {
        "loadState": "pristine",
        "threadLoadState": "pristine",
      }
    `);
  });

  it("loads the thread that route events name", async () => {
    const { logic, globalLogic, getThreadCalls } = await setup();

    await globalLogic.events.emit({
      type: "openRoute",
      route: "agent-chat",
      threadId: THREAD_ID,
    });
    await vi.waitFor(() => expect(logic.state.threadLoadState).toBe("success"));
    await globalLogic.events.emit({
      type: "sidebarOpen",
      route: "agent-chat",
      agentSessionId: THREAD_ID,
    });
    await vi.waitFor(() => expect(getThreadCalls).toHaveLength(2));

    expect(getThreadCalls).toEqual([THREAD_ID, THREAD_ID]);
    expect(threadState(logic.state)).toMatchInlineSnapshot(`
      {
        "isHistoryOnlyThread": false,
        "messageRoles": [
          "user",
          "assistant",
          "draft",
        ],
        "threadId": "stored thread",
        "threadLoadState": "success",
      }
    `);
  });

  it("starts a new chat from the new session event", async () => {
    const { logic, globalLogic } = await setup();
    await logic.loadThread(THREAD_ID);

    await globalLogic.events.emit({
      type: "newAgentChatSession",
      skipConfirmation: true,
    });

    expect(threadState(logic.state)).toMatchInlineSnapshot(`
      {
        "isHistoryOnlyThread": false,
        "messageRoles": [
          "draft",
        ],
        "threadId": "other thread",
        "threadLoadState": "pristine",
      }
    `);
  });

  it("selects the provider connection of the send message event", async () => {
    const { logic, globalLogic, startRequests, pendingStarts, taskSelections } =
      await setup();
    let draft = doc("Summarize the saved page");
    // The Logic reads and clears only the draft content of this editor.
    const editor = {
      getEditorJSONState: () => draft,
      setContent: (next: JSONContent) => {
        draft = next;
      },
      isEmpty: () => false,
      isReady: () => true,
    };
    globalLogic.registerEditor(
      logic.getEditorCacheId("1"),
      editor as unknown as MemexEditorRef,
    );

    await globalLogic.events.emit({
      type: "sendAgentChatMessage",
      bypassAuthGate: true,
      bypassClientActionGate: true,
      providerRuntimeConnectionId: "connection-from-event",
    });

    await pendingStarts.next();

    expect(startRequests).toHaveLength(1);
    expect(taskSelections.at(-1)?.connectionId).toBe("connection-from-event");
    expect({
      threadRuntime: logic.state.threadRuntime,
      selectedModelSource: logic.state.selectedModelSource,
      sentRoles: logic.state.messages.map(
        (message) => message.llmMessage?.role ?? "draft",
      ),
    }).toMatchInlineSnapshot(`
      {
        "selectedModelSource": {
          "connectionId": "connection-from-event",
          "type": "provider_runtime",
        },
        "sentRoles": [
          "user",
          "draft",
          "draft",
        ],
        "threadRuntime": "provider",
      }
    `);
  });
});

describe("AIChatLogic input changes", () => {
  it("loads the thread history when the controlled sidebar opens", async () => {
    const test = await setup();
    const { logic } = test;
    const loadState = () =>
      logic.plugins.threadHistory.state.sections.allChats.loadState;
    const before = loadState();

    logic.receiveInputs(
      inputs(test, { controlledThreadHistorySidebarIsOpen: true }),
    );

    expect(before).toBe("pristine");
    expect(loadState()).not.toBe("pristine");
  });

  it("follows the auth inputs and the global state", async () => {
    const test = await setup();
    const { logic } = test;
    const steps = [logic.state.authGateState];

    logic.receiveInputs(
      inputs(test, { hasUser: false, hasAuthSession: false }),
    );
    steps.push(logic.state.authGateState);
    logic.receiveInputs(inputs(test, { hasUser: true, hasAuthSession: true }));
    steps.push(logic.state.authGateState);

    expect(steps).toMatchInlineSnapshot(`
      [
        "allowed",
        "blocked",
        "allowed",
      ]
    `);
  });

  it("shows new shared thread entities from the inputs", async () => {
    const test = await setup();
    const { logic } = test;

    logic.receiveInputs(
      inputs(test, { sharedThreadEntities: threadEntities(), readOnly: true }),
    );
    await vi.waitFor(() => expect(logic.state.threadId).toBe(THREAD_ID));

    expect(threadState(logic.state)).toMatchInlineSnapshot(`
      {
        "isHistoryOnlyThread": false,
        "messageRoles": [
          "user",
          "assistant",
        ],
        "threadId": "stored thread",
        "threadLoadState": "success",
      }
    `);
  });

  it("shows shared thread entities on request", async () => {
    const test = await setup();
    const { logic } = test;

    logic.receiveInputs(
      inputs(test, { sharedThreadEntities: threadEntities(), readOnly: false }),
    );
    await vi.waitFor(
      () => expect(logic.state.threadLoadState).toBe("success"),
      { timeout: 5000 },
    );

    expect(threadState(logic.state)).toMatchInlineSnapshot(`
      {
        "isHistoryOnlyThread": false,
        "messageRoles": [
          "user",
          "assistant",
          "draft",
        ],
        "threadId": "stored thread",
        "threadLoadState": "success",
      }
    `);
  });
});

describe("AIChatLogic prompts", () => {
  it("adds a prompt template to the draft and applies its settings", async () => {
    const { logic } = await setup();
    const draft = logic.state.messages.at(-1);
    if (!draft) throw new Error("Expected a draft");
    logic.handleMessageContentChanged(draft.id.toString(), doc("Earlier"));
    const template: PromptTemplate = {
      id: "template-1",
      title: "Summary",
      promptText: "Summarize the video",
      promptContent: doc("Summarize the video"),
      orderPos: 0,
      icon: "",
      model: null,
      thinkingLevel: "high",
    };

    await logic.applyPromptTemplate(template);

    expect({
      draft: getTextContent(logic.state.messages.at(-1)?.content ?? ""),
      thinkingLevel: logic.modelSelection.selectedThinkingLevel,
    }).toMatchInlineSnapshot(`
      {
        "draft": "EarlierSummarize the video",
        "thinkingLevel": "high",
      }
    `);
  });

  it("builds the conversation context from the messages", async () => {
    const { logic } = await setup();
    await logic.loadThread(THREAD_ID);

    const context = await logic.buildConversationContext(
      logic.state.messages.filter((message) => message.llmMessage != null),
    );

    expect(
      context.map((message) => ({
        role: message.role,
        start: String(message.content).slice(0, 40),
      })),
    ).toMatchInlineSnapshot(`
      [
        {
          "role": "user",
          "start": "User request: summarize the first 3min:",
        },
        {
          "role": "assistant",
          "start": "The hosts explain that getting Steve Job",
        },
      ]
    `);
  });

  it("continues a read-only thread in a new thread", async () => {
    const { logic, startRequests, sendSteveJobsPrompt } = await setup({
      getThread: async () => threadEntities("another-user"),
    });
    await logic.loadThread(THREAD_ID);
    const before = threadState(logic.state);

    void sendSteveJobsPrompt();
    await vi.waitFor(() => expect(startRequests).toHaveLength(1));

    expect(before).toMatchInlineSnapshot(`
      {
        "isHistoryOnlyThread": false,
        "messageRoles": [
          "user",
          "assistant",
        ],
        "threadId": "stored thread",
        "threadLoadState": "success",
      }
    `);
    expect(logic.state.threadId).not.toBe(THREAD_ID);
  });
});
