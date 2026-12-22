// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { JSONContent } from "@tiptap/core";
import type { MemexEditorRef } from "@/features/editor/types";
import type { AIChatComposerProps } from "./ai-chat-composer-types";
import {
  CAPTURED_MESSAGE_ID_A,
  STEVE_JOBS_PARTIAL_BULLET,
  makeExecutionEvent,
} from "./test-fixtures/ai-chat-stream-lifecycle-fixtures";
import { setupChatStreamLifecycleTest } from "./test-fixtures/ai-chat-stream-lifecycle-harness";

const EDITOR_ID = "composer-1";

const doc = (text: string): JSONContent => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

function composerProps(
  overrides: Partial<AIChatComposerProps> = {},
): AIChatComposerProps & {
  calls: Array<[string, ...unknown[]]>;
} {
  const calls: Array<[string, ...unknown[]]> = [];
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push([name, ...args]);
    };
  return {
    editorId: EDITOR_ID,
    content: doc("draft"),
    selectedModelValue: "provider-runtime:codex:gpt-6.1-terra",
    hasOpenRouterKey: false,
    editMode: "edit",
    modelSelectionEnabled: true,
    providerNativeModelSelector: true,
    availableModelsLoadState: "success",
    selectedModelIds: [],
    onContentRendered: record("onContentRendered"),
    onModelSelectorOpen: record("onModelSelectorOpen"),
    onDraftContentChanged: record("onDraftContentChanged"),
    onContentChanged: record("onContentChanged"),
    onConfirm: record("onConfirm"),
    onFocus: record("onFocus"),
    onReadOnlyActivation: record("onReadOnlyActivation"),
    onInitialDisplayReady: record("onInitialDisplayReady"),
    ...overrides,
    calls,
  };
}

function fakeEditor() {
  const calls: Array<[string, ...unknown[]]> = [];
  const editor = {
    onBlur: () => calls.push(["onBlur"]),
    focusWithoutHostScroll: (value: boolean) =>
      calls.push(["focusWithoutHostScroll", value]),
  };
  // The Logic calls only these editor methods for the composer.
  return { ref: editor as unknown as MemexEditorRef, calls };
}

async function setup() {
  const test = await setupChatStreamLifecycleTest();
  onTestFinished(test.dispose);
  return test;
}

describe("AIChatLogic composer", () => {
  it("reacts to the props of a rendered composer", async () => {
    const { logic } = await setup();
    const props = composerProps({ providerNativeModelSelector: false });

    logic.composer.updateComposer(props);
    logic.composer.updateComposer(props);

    expect(props.calls).toMatchInlineSnapshot(`
      [
        [
          "onModelSelectorOpen",
        ],
        [
          "onContentRendered",
        ],
      ]
    `);
    expect(logic.composer.getComposerUiState(EDITOR_ID)).toMatchInlineSnapshot(`
      {
        "instantExecute": {
          "completed": false,
          "confirmed": false,
          "observedRunning": false,
        },
        "isInitialEditorDisplayReady": false,
        "isModelDropdownOpen": false,
        "isOpenRouterKeyManagerOpen": false,
      }
    `);
  });

  it("opens and closes the model menu and the OpenRouter key manager", async () => {
    const { logic } = await setup();
    const props = composerProps();
    logic.composer.updateComposer(props);
    const events: unknown[] = [];
    const unlisten = logic.events.listen((event) => {
      events.push(event);
    });
    onTestFinished(unlisten);

    logic.composer.toggleComposerModelDropdown(EDITOR_ID);
    expect(
      logic.composer.getComposerUiState(EDITOR_ID).isModelDropdownOpen,
    ).toBe(true);
    expect(props.calls).toContainEqual(["onModelSelectorOpen"]);
    logic.composer.setComposerModelDropdownOpen(EDITOR_ID, false);
    expect(
      logic.composer.getComposerUiState(EDITOR_ID).isModelDropdownOpen,
    ).toBe(false);

    logic.composer.setComposerOpenRouterKeyManagerOpen(EDITOR_ID, true);
    logic.composer.setComposerOpenRouterKeyManagerOpen(EDITOR_ID, true);
    expect(events).toMatchInlineSnapshot(`
      [
        {
          "editorId": "composer-1",
          "type": "openRouterKeyManagerOpened",
        },
      ]
    `);

    logic.composer.markComposerInitialDisplayReady(EDITOR_ID);
    expect(
      logic.composer.getComposerUiState(EDITOR_ID).isInitialEditorDisplayReady,
    ).toBe(true);
    expect(props.calls.at(-1)).toEqual(["onInitialDisplayReady"]);
  });

  it("passes content changes and the confirm to the composer props", async () => {
    const { logic } = await setup();
    const props = composerProps();
    logic.composer.updateComposer(props);
    const editor = fakeEditor();
    const forwarded = { current: null as MemexEditorRef | null };
    logic.composer.setComposerEditorRef(EDITOR_ID, editor.ref, forwarded);
    expect(forwarded.current).toBe(editor.ref);
    const forwardedFn = vi.fn();
    logic.composer.setComposerEditorRef(EDITOR_ID, editor.ref, forwardedFn);
    expect(forwardedFn).toHaveBeenCalledWith(editor.ref);

    logic.composer.onComposerContentChanged(EDITOR_ID, doc("typed"));
    logic.composer.onComposerConfirm(EDITOR_ID, {
      instantExecute: true,
      userActionId: "action-1",
    });

    expect(props.calls.slice(-3)).toMatchInlineSnapshot(`
      [
        [
          "onDraftContentChanged",
          {
            "content": [
              {
                "content": [
                  {
                    "text": "typed",
                    "type": "text",
                  },
                ],
                "type": "paragraph",
              },
            ],
            "type": "doc",
          },
        ],
        [
          "onContentChanged",
          {
            "content": [
              {
                "content": [
                  {
                    "text": "typed",
                    "type": "text",
                  },
                ],
                "type": "paragraph",
              },
            ],
            "type": "doc",
          },
        ],
        [
          "onConfirm",
          {
            "instantExecute": true,
            "userActionId": "action-1",
          },
        ],
      ]
    `);
    expect(editor.calls).toEqual([["onBlur"]]);
    expect(
      logic.composer.isInstantExecuteInFlight(EDITOR_ID, logic.state),
    ).toBe(true);
    expect(
      logic.composer.hasPendingInstantExecuteCommand(EDITOR_ID, logic.state),
    ).toBe(false);
    expect(
      logic.composer.getInstantExecuteDraftContent(
        EDITOR_ID,
        doc("kept"),
        logic.state,
      ),
    ).toEqual(doc("kept"));
  });

  it("follows a confirmed instant execute while it runs", async () => {
    const { logic } = await setup();
    logic.composer.updateComposer(composerProps());
    logic.composer.onComposerConfirm(EDITOR_ID, { instantExecute: true });

    logic.composer.updateComposer(composerProps({ isRunning: true }));
    expect(logic.composer.getComposerUiState(EDITOR_ID).instantExecute)
      .toMatchInlineSnapshot(`
      {
        "completed": false,
        "confirmed": true,
        "observedRunning": true,
      }
    `);
    logic.composer.updateComposer(composerProps({ isRunning: false }));
    expect(logic.composer.getComposerUiState(EDITOR_ID).instantExecute)
      .toMatchInlineSnapshot(`
      {
        "completed": true,
        "confirmed": true,
        "observedRunning": true,
      }
    `);
  });

  it("activates a composer, or asks for a writable chat when it is read-only", async () => {
    const { logic } = await setup();
    const editor = fakeEditor();
    logic.composer.setComposerEditorRef(EDITOR_ID, editor.ref);
    const props = composerProps();
    logic.composer.updateComposer(props);

    logic.composer.onComposerActivation(EDITOR_ID);
    logic.composer.onInactiveComposerMouseDown(EDITOR_ID);
    expect(props.calls.at(-1)).toEqual(["onFocus"]);
    expect(editor.calls).toEqual([["focusWithoutHostScroll", true]]);

    const readOnly = composerProps({ readOnly: true });
    logic.composer.updateComposer(readOnly);
    logic.composer.onComposerActivation(EDITOR_ID);
    logic.composer.onInactiveComposerMouseDown(EDITOR_ID);
    expect(
      readOnly.calls.filter(([name]) => name === "onReadOnlyActivation"),
    ).toHaveLength(2);
  });

  it("gives each composer its voice input", async () => {
    const { logic } = await setup();
    const props = composerProps();
    logic.composer.updateComposer(props);

    const voiceInput = logic.composer.getComposerVoiceInputLogic(
      EDITOR_ID,
      props,
    );

    expect(voiceInput).toBe(
      logic.composer.getComposerVoiceInputLogic(EDITOR_ID, props),
    );
  });

  it("queues a confirmed draft while a reply streams", async () => {
    const test = await setup();
    const { logic, globalLogic } = test;
    void test.sendSteveJobsPrompt(1);
    const stream = await test.streams.next();
    stream.push(
      makeExecutionEvent(stream.executionId, 1, {
        type: "message_delta",
        messageId: CAPTURED_MESSAGE_ID_A,
        text: STEVE_JOBS_PARTIAL_BULLET,
      }),
    );
    await test.waitForPartialMarkdown();
    const draft = logic.state.messages.at(-1);
    if (!draft) throw new Error("Expected a draft");
    let content = doc("follow-up question");
    const editor = {
      getEditorJSONState: () => content,
      setContent: (next: JSONContent) => {
        content = next;
      },
    };
    // The Logic reads and clears only the draft content here.
    globalLogic.registerEditor(
      logic.getEditorCacheId(draft.id.toString()),
      editor as unknown as MemexEditorRef,
    );

    logic.composer.confirmMessage(draft, {
      index: logic.state.messages.length - 1,
      isLastMessage: true,
      debugAskAIEnabled: false,
    });

    expect(
      logic.state.queuedFollowUpMessages.map((message) => message.preview),
    ).toEqual(["follow-up question"]);
    expect(globalLogic.state.activeEditorId).toBe(
      logic.getEditorCacheId(draft.id.toString()),
    );
  });
});
