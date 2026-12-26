// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { JSONContent } from "@tiptap/core";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { MemexEditorRef } from "@/features/editor/types";
import {
  STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID,
  steveJobsDConferenceLocalhostYoutubeEntity,
} from "./test-fixtures/steve-jobs-d-conference-localhost-copy";
import { setupChatStreamLifecycleTest } from "./test-fixtures/ai-chat-stream-lifecycle-harness";

const THREAD_ID = STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID;

const doc = (text: string): JSONContent => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

function createFakeEditor(initial: JSONContent = doc("")) {
  let content = initial;
  const calls: Array<[string, ...unknown[]]> = [];
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push([name, ...args]);
    };
  const editor = {
    isReady: () => true,
    isEmpty: () => false,
    getEditorJSONState: () => content,
    setContent: (next: JSONContent) => {
      calls.push(["setContent", next]);
      content = next;
    },
    addMention: async (...args: unknown[]) => {
      calls.push(["addMention", ...args]);
    },
    focus: record("focus"),
    focusWithoutHostScroll: record("focusWithoutHostScroll"),
    focusEndWithoutHostScroll: record("focusEndWithoutHostScroll"),
    appendContent: record("appendContent"),
    appendStructuredContent: record("appendStructuredContent"),
  };
  // The Logic calls only these editor methods here.
  return { ref: editor as unknown as MemexEditorRef, calls };
}

async function setup() {
  const test = await setupChatStreamLifecycleTest();
  onTestFinished(test.dispose);
  const { logic, globalLogic } = test;
  const registerEditor = (
    messageId: string | number,
    initial?: JSONContent,
  ) => {
    const editor = createFakeEditor(initial);
    globalLogic.registerEditor(
      logic.getEditorCacheId(String(messageId)),
      editor.ref,
    );
    return editor;
  };
  return { ...test, registerEditor };
}

describe("AIChatLogic message editing", () => {
  it("restores a user message when its edit is cancelled", async () => {
    const { logic, registerEditor } = await setup();
    await logic.loadThread(THREAD_ID);
    const userMessage = logic.state.messages.find(
      (message) => message.llmMessage?.role === "user",
    );
    if (!userMessage) throw new Error("Expected a user message");
    const id = String(userMessage.id);
    const original = userMessage.content;
    const editor = registerEditor(id);

    logic.setEditMode(id, "edit");
    logic.handleMessageContentChanged(id, doc("changed question"));
    expect(logic.state.editModes[id]).toBe("edit");

    logic.cancelMessageEdit(id);

    expect(
      logic.state.messages.find((message) => String(message.id) === id)
        ?.content,
    ).toEqual(original);
    expect(logic.state.editModes[id]).toBe("view");
    expect(editor.calls).toEqual([["setContent", original]]);
    logic.cancelMessageEdit(id);
    expect(editor.calls).toHaveLength(1);
  });

  it("adds a searched page and a tag to the draft", async () => {
    const { logic, registerEditor } = await setup();
    const draftId = String(logic.state.messages.at(-1)?.id);
    const editor = registerEditor(draftId);

    logic.setSearchOpen(draftId, true);
    expect(logic.state.isSearchOpen[draftId]).toBe(true);
    await logic.handleSearchSelect(draftId, {
      id: "page-1",
      searchChunkContext: { chunkId: "chunk-1" },
    } as unknown as ContentEntity & { searchChunkContext?: never });
    expect(logic.state.isSearchOpen[draftId]).toBe(false);
    await logic.handleTagSelect(draftId, {
      id: "tag-1",
      name: "Research",
    } as never);

    expect(editor.calls).toMatchInlineSnapshot(`
      [
        [
          "focus",
          true,
        ],
        [
          "addMention",
          {
            "contentId": "page-1",
            "searchChunkContext": "{"chunkId":"chunk-1"}",
          },
        ],
        [
          "focus",
          true,
        ],
        [
          "addMention",
          {
            "contentId": "tag-1",
            "tagId": "tag-1",
          },
        ],
      ]
    `);
  });

  it("sets the active editor and appends a prompt to it", async () => {
    const { logic, globalLogic, registerEditor } = await setup();
    const draftId = String(logic.state.messages.at(-1)?.id);
    const editor = registerEditor(draftId);

    logic.appendPromptToActiveEditor("ignored without an active editor");
    logic.setActiveEditorId(draftId);
    expect(globalLogic.state.activeEditorId).toBe(
      logic.getEditorCacheId(draftId),
    );
    logic.appendPromptToActiveEditor("Summarize this page");

    expect(editor.calls).toMatchInlineSnapshot(`
      [
        [
          "appendContent",
          "<p>Summarize this page</p>",
        ],
      ]
    `);
  });

  it("quotes a saved reply into the draft", async () => {
    const { logic, registerEditor } = await setup();
    await logic.loadThread(THREAD_ID);
    const reply = logic.state.messages.find(
      (message) => message.llmMessage?.role === "assistant",
    );
    const draft = logic.state.messages.at(-1);
    if (!reply || !draft) throw new Error("Expected a reply and a draft");
    const editor = registerEditor(draft.id);

    await logic.quoteAssistantMessage(reply.id, "first\nsecond");

    expect(logic.state.editModes[String(draft.id)]).toBe("edit");
    expect(editor.calls).toMatchInlineSnapshot(`
      [
        [
          "focusEndWithoutHostScroll",
          true,
        ],
        [
          "addMention",
          {
            "chatMessageId": "4f30fc7a-77fb-4b17-8628-cf60310df458:assistant:2",
            "contentId": "4f30fc7a-77fb-4b17-8628-cf60310df458",
          },
        ],
        [
          "appendStructuredContent",
          [
            {
              "content": [
                {
                  "content": [
                    {
                      "text": "first",
                      "type": "text",
                    },
                  ],
                  "type": "paragraph",
                },
                {
                  "content": [
                    {
                      "text": "second",
                      "type": "text",
                    },
                  ],
                  "type": "paragraph",
                },
              ],
              "type": "blockquote",
            },
            {
              "type": "paragraph",
            },
          ],
        ],
        [
          "focusEndWithoutHostScroll",
          true,
        ],
      ]
    `);
  });

  it("does not quote into a chat without a thread", async () => {
    const { logic } = await setup();

    await expect(logic.quoteAssistantMessage(1, "text")).rejects.toThrow(
      "The chat is no longer available for quoting",
    );
  });

  it("copies a reply as Markdown", async () => {
    const { logic, services } = await setup();
    await logic.loadThread(THREAD_ID);
    const copyText = vi
      .spyOn(services.clipboard, "copyText")
      .mockResolvedValue(undefined);
    const reply = logic.state.messages.find(
      (message) => message.llmMessage?.role === "assistant",
    );
    if (!reply) throw new Error("Expected a reply");

    await logic.copyMessage(reply.id, "markdown");
    await logic.copyMessage(9999, "markdown");

    expect(copyText).toHaveBeenCalledTimes(1);
    expect(
      String(copyText.mock.calls[0][0]).slice(0, 120),
    ).toMatchInlineSnapshot(
      `"- The hosts explain that getting Steve Jobs to appear on stage required a “dance” (back-and-forth), because he didn’t us"`,
    );
  });
});

describe("AIChatLogic copies with formats", () => {
  const REFERENCE_ID = steveJobsDConferenceLocalhostYoutubeEntity.id;
  const list: JSONContent = {
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 2 },
        content: [{ type: "text", text: "Jobs & Gates" }],
      },
      {
        type: "orderedList",
        content: ["First", "Second"].map((text) => ({
          type: "listItem",
          content: [{ type: "paragraph", content: [{ type: "text", text }] }],
        })),
      },
      {
        type: "paragraph",
        content: [
          { type: "text", text: "See " },
          {
            type: "memex-reference",
            attrs: { contentId: REFERENCE_ID, label: "[1]" },
          },
        ],
      },
    ],
  };

  it("copies a message in each format", async () => {
    const { logic, services, registerEditor } = await setup();
    await logic.loadThread(THREAD_ID);
    const message = logic.state.messages.find(
      ({ llmMessage }) => llmMessage?.role === "user",
    );
    if (!message) throw new Error("Expected a user message");
    registerEditor(message.id, list);
    const copied: unknown[] = [];
    vi.spyOn(services.clipboard, "copyText").mockImplementation(
      async (text) => {
        copied.push(text);
      },
    );
    vi.spyOn(services.clipboard, "copyRichContent").mockImplementation(
      async (content) => {
        copied.push(content);
      },
    );

    await logic.copyMessage(message.id, "markdown");
    await logic.copyMessage(message.id, "html");
    await logic.copyMessage(message.id, "rich-text");

    expect(copied).toMatchInlineSnapshot(`
      [
        "## Jobs & Gates

      1. First
      2. Second

      See [9](https://www.youtube.com/watch?v=boCM-3W6-Sk)",
        "<h2>Jobs &amp; Gates</h2><ol><li><p>First</p></li><li><p>Second</p></li></ol><p>See <a target="_blank" href="https://www.youtube.com/watch?v=boCM-3W6-Sk">[9]</a></p>",
        {
          "html": "<h2>Jobs &amp; Gates</h2><ol><li><p>First</p></li><li><p>Second</p></li></ol><p>See [<a target="_blank" href="https://www.youtube.com/watch?v=boCM-3W6-Sk">9</a>]</p>",
          "plainText": "Jobs & Gates

      1. First

      2. Second

      See [9]",
        },
      ]
    `);
  });
});

describe("AIChatLogic references", () => {
  it("inserts a reference into a ready editor", async () => {
    const { logic, globalLogic, registerEditor } = await setup();
    const draftId = String(logic.state.messages.at(-1)?.id);
    const editorId = logic.getEditorCacheId(draftId);
    const editor = registerEditor(draftId);

    await logic.insertReference({
      editorId,
      contentEntityId: "page-2",
    } as never);

    expect(globalLogic.state.activeEditorId).toBe(editorId);
    expect(editor.calls).toMatchInlineSnapshot(`
      [
        [
          "addMention",
          {
            "contentId": "page-2",
            "searchChunkContext": undefined,
          },
        ],
        [
          "focusWithoutHostScroll",
          true,
        ],
      ]
    `);
  });

  it("lists the reference numbers of a loaded thread", async () => {
    const { logic } = await setup();
    await logic.loadThread(THREAD_ID);

    expect(logic.state.referenceMap).toMatchInlineSnapshot(`
      {
        "40b0655a-e112-57fd-9b13-cbd4b7032cdd": 3,
        "461d95aa-8ac0-52a6-8cd3-e30fa3ac1d42": 7,
        "58c755e9-3910-5676-97e2-95c31be1ecbc": 8,
        "8aef5012-ce21-5ce7-855b-d361345b5657": 2,
        "8df6def7-cce4-5de6-8401-9b1554a66b7a": 6,
        "c800081d-1aad-5503-aad2-4b5f82bcd7a9": 1,
        "eaae1137-c2a7-53c4-af41-b412772c7a92": 5,
        "f9b12e4c-298f-5fb6-983f-a97a8a6807ed": 4,
        "fcdff55f-ef24-5898-bda1-4df88a005236": 9,
      }
    `);
    expect(logic.externalReferenceCounters).toMatchInlineSnapshot(`
      {
        "40b0655a-e112-57fd-9b13-cbd4b7032cdd": 3,
        "461d95aa-8ac0-52a6-8cd3-e30fa3ac1d42": 7,
        "58c755e9-3910-5676-97e2-95c31be1ecbc": 8,
        "8aef5012-ce21-5ce7-855b-d361345b5657": 2,
        "8df6def7-cce4-5de6-8401-9b1554a66b7a": 6,
        "c800081d-1aad-5503-aad2-4b5f82bcd7a9": 1,
        "eaae1137-c2a7-53c4-af41-b412772c7a92": 5,
        "f9b12e4c-298f-5fb6-983f-a97a8a6807ed": 4,
        "fcdff55f-ef24-5898-bda1-4df88a005236": 9,
      }
    `);
  });

  it("restarts the saved conversation at an edited user message", async () => {
    const test = await setup();
    const { logic, startRequests } = test;
    await logic.loadThread(THREAD_ID);
    const userMessage = logic.state.messages.find(
      (message) => message.llmMessage?.role === "user",
    );
    if (!userMessage) throw new Error("Expected a saved user message");

    void logic.sendMessage(Number(userMessage.id), {
      queuedContent: doc("What did he say about the iPhone?"),
      bypassAuthGate: true,
      bypassClientActionGate: true,
    });
    await test.pendingStarts.next();
    expect(startRequests).toHaveLength(1);

    expect({
      persistedMessageId: userMessage.persistedMessageId,
      conversationRestart: startRequests[0]?.conversationRestart,
    }).toMatchInlineSnapshot(`
      {
        "conversationRestart": {
          "expectedRevision": 1,
          "messageId": "4f30fc7a-77fb-4b17-8628-cf60310df458:user:1",
        },
        "persistedMessageId": "4f30fc7a-77fb-4b17-8628-cf60310df458:user:1",
      }
    `);
  });
});
