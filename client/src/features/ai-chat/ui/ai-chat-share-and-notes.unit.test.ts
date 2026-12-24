// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { SharedLibraryEntryLinkListItem } from "@app/common/features/sharing/types";
import type { AIChatState } from "./ai-chat-logic-types";
import { STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID } from "./test-fixtures/steve-jobs-d-conference-localhost-copy";
import { setupChatStreamLifecycleTest } from "./test-fixtures/ai-chat-stream-lifecycle-harness";

const THREAD_ID = STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID;

const sharedLink = (
  overrides: Partial<SharedLibraryEntryLinkListItem> = {},
): SharedLibraryEntryLinkListItem => ({
  sharedResourceId: "shared-resource-1",
  accessMode: "public_link",
  libraryEntryId: "library-entry-1",
  contentId: THREAD_ID,
  contentType: "chatThread",
  createdAt: "2026-01-01T00:00:00.000Z",
  publicToken: "public-token-1",
  ...overrides,
});

async function setup(
  options?: Parameters<typeof setupChatStreamLifecycleTest>[0],
) {
  const test = await setupChatStreamLifecycleTest(options);
  onTestFinished(test.dispose);
  const events: unknown[] = [];
  const unlisten = test.globalLogic.events.listen((event) => {
    if (event.type !== "showError") events.push(event);
  });
  onTestFinished(unlisten);
  return { ...test, events };
}

function shareState(state: Readonly<AIChatState>) {
  return {
    open: state.isShareDropdownOpen,
    // The origin comes from the runtime configuration.
    sharePath: state.shareUrl?.replace(/^https?:\/\/[^/]+/, ""),
    creationState: state.shareCreationState,
    creationError: state.shareCreationError,
    linksLoadState: state.sharedThreadLinksLoadState,
    linksLoadError: state.sharedThreadLinksLoadError,
    linkTokens: state.sharedThreadLinks.map((link) => link.publicToken),
  };
}

describe("AIChatLogic share link", () => {
  it("opens the share menu, loads the links and reuses the thread link", async () => {
    const { logic } = await setup({
      sharedLinks: {
        list: async () => [
          sharedLink(),
          sharedLink({ accessMode: "invite_only" as never, publicToken: "x" }),
        ],
      },
    });
    await logic.loadThread(THREAD_ID);
    const button = document.createElement("button");
    logic.setShareButtonElement(button);
    expect(logic.shareButtonRef).toBe(button);

    logic.openShareDropdown();
    await vi.waitFor(
      () => expect(logic.state.sharedThreadLinksLoadState).toBe("success"),
      { timeout: 5000 },
    );
    expect(logic.state.shareAnchorElement).toBe(button);
    expect(shareState(logic.state)).toMatchInlineSnapshot(`
      {
        "creationError": null,
        "creationState": "pristine",
        "linkTokens": [
          "public-token-1",
        ],
        "linksLoadError": null,
        "linksLoadState": "success",
        "open": true,
        "sharePath": undefined,
      }
    `);

    logic.createSharedThreadLink();
    await vi.waitFor(
      () => expect(logic.state.shareCreationState).toBe("success"),
      { timeout: 5000 },
    );
    expect(shareState(logic.state)).toMatchInlineSnapshot(`
      {
        "creationError": null,
        "creationState": "success",
        "linkTokens": [
          "public-token-1",
        ],
        "linksLoadError": null,
        "linksLoadState": "success",
        "open": true,
        "sharePath": "/ask/4f30fc7a-77fb-4b17-8628-cf60310df458?invite=public-token-1",
      }
    `);

    logic.closeShareDropdown();
    expect(logic.state.isShareDropdownOpen).toBe(false);
  });

  it("creates a link for a thread without one", async () => {
    const ensured: string[] = [];
    const { logic } = await setup({
      sharedLinks: {
        ensure: async (contentId) => {
          ensured.push(contentId);
          return sharedLink({ publicToken: "new-token" });
        },
      },
    });
    await logic.loadThread(THREAD_ID);

    logic.createSharedThreadLink();
    await vi.waitFor(() =>
      expect(logic.state.shareCreationState).toBe("success"),
    );

    expect(ensured).toEqual([THREAD_ID]);
    expect(shareState(logic.state)).toMatchInlineSnapshot(`
      {
        "creationError": null,
        "creationState": "success",
        "linkTokens": [
          "new-token",
        ],
        "linksLoadError": null,
        "linksLoadState": "success",
        "open": false,
        "sharePath": "/ask/4f30fc7a-77fb-4b17-8628-cf60310df458?invite=new-token",
      }
    `);
  });

  it("copies the link of its own thread when a new chat opens first", async () => {
    const ensure = Promise.withResolvers<SharedLibraryEntryLinkListItem>();
    const { logic, services } = await setup({
      sharedLinks: { ensure: () => ensure.promise },
    });
    const copyText = vi
      .spyOn(services.clipboard, "copyText")
      .mockResolvedValue(undefined);
    await logic.loadThread(THREAD_ID);

    logic.createSharedThreadLink();
    await logic.createNewThread();
    ensure.resolve(sharedLink({ publicToken: "late-token" }));
    await vi.waitFor(() =>
      expect(logic.state.shareCreationState).toBe("success"),
    );

    expect(copyText.mock.calls.map(([text]) => text)).toEqual([
      logic.buildPublicSharedThreadUrl("late-token", THREAD_ID),
    ]);
    expect(logic.state.shareUrl).toBeUndefined();
    expect(logic.state.sharedThreadLinks).toEqual([]);
  });

  it("reports a failed link of a thread that is no longer open", async () => {
    const ensure = Promise.withResolvers<SharedLibraryEntryLinkListItem>();
    const { logic, capturedErrors } = await setup({
      sharedLinks: { ensure: () => ensure.promise },
    });
    await logic.loadThread(THREAD_ID);

    logic.createSharedThreadLink();
    await logic.createNewThread();
    const failure = new Error("Sharing is off");
    ensure.reject(failure);

    await vi.waitFor(() => expect(capturedErrors).toHaveLength(1));
    expect(capturedErrors[0]).toEqual({
      type: "captureError",
      error: failure,
      options: {
        context: "AI chat share link creation failed",
        errorClass: "red",
      },
    });
    expect(logic.state.shareCreationError).toBeNull();
  });

  it("finishes the link when the chat closes", async () => {
    const ensure = Promise.withResolvers<SharedLibraryEntryLinkListItem>();
    const { logic, services } = await setup({
      sharedLinks: { ensure: () => ensure.promise },
    });
    const copyText = vi
      .spyOn(services.clipboard, "copyText")
      .mockResolvedValue(undefined);
    await logic.loadThread(THREAD_ID);

    logic.createSharedThreadLink();
    await logic.cleanup();
    ensure.resolve(sharedLink({ publicToken: "late-token" }));

    await vi.waitFor(() =>
      expect(copyText.mock.calls.map(([text]) => text)).toEqual([
        logic.buildPublicSharedThreadUrl("late-token", THREAD_ID),
      ]),
    );
  });

  it("shows a failed link creation and a failed link list", async () => {
    const { logic } = await setup({
      sharedLinks: {
        list: async () => {
          throw new Error("Links are offline");
        },
        ensure: async () => {
          throw new Error("Sharing is off");
        },
      },
    });
    await logic.loadThread(THREAD_ID);

    logic.openShareDropdown();
    await vi.waitFor(() =>
      expect(logic.state.sharedThreadLinksLoadState).toBe("error"),
    );
    logic.createSharedThreadLink();
    await vi.waitFor(() =>
      expect(logic.state.shareCreationState).toBe("error"),
    );

    expect(shareState(logic.state)).toMatchInlineSnapshot(`
      {
        "creationError": "Sharing is off",
        "creationState": "error",
        "linkTokens": [],
        "linksLoadError": "Links are offline",
        "linksLoadState": "error",
        "open": true,
        "sharePath": undefined,
      }
    `);
  });

  it("builds the public link of a thread and of an invite", async () => {
    const { logic } = await setup();

    expect(logic.buildPublicSharedThreadUrl("token-a", "thread-a")).toMatch(
      /token-a/,
    );
    expect(logic.buildPublicSharedThreadUrl("token b")).toMatch(
      /\/invite\?key=token%20b$/,
    );
  });

  it("does not share a new chat", async () => {
    const ensure = vi.fn(async () => sharedLink());
    const { logic } = await setup({ sharedLinks: { ensure } });

    logic.createSharedThreadLink();

    expect(ensure).not.toHaveBeenCalled();
    expect(logic.state.shareCreationState).toBe("pristine");
  });
});

describe("AIChatLogic response notes", () => {
  it("saves a reply as a note of the thread and opens it", async () => {
    const { logic, globalLogic, events } = await setup();
    await logic.loadThread(THREAD_ID);
    const saveNote = vi
      .spyOn(globalLogic, "saveNoteToPage")
      .mockResolvedValue(undefined as never);
    const reply = logic.state.messages.find(
      (message) => message.llmMessage?.role === "assistant",
    );
    if (!reply) throw new Error("Expected a reply");

    logic.openOrCreateResponseNote(reply.id, false);
    await vi.waitFor(() => expect(saveNote).toHaveBeenCalledTimes(1));

    const note = logic.state.responseNotesByMessageId[reply.id];
    expect(note?.targetContentId).toBe(THREAD_ID);
    const [content, targetId, noteId, fourth] = saveNote.mock.calls[0];
    expect({
      contentType: (content as { type?: string }).type,
      targetId,
      noteIdMatches: noteId === note?.noteId,
      fourth,
    }).toMatchInlineSnapshot(`
      {
        "contentType": "doc",
        "fourth": false,
        "noteIdMatches": true,
        "targetId": "4f30fc7a-77fb-4b17-8628-cf60310df458",
      }
    `);

    logic.openOrCreateResponseNote(reply.id, true);
    expect(events.at(-1)).toEqual({
      type: "showNotes",
      contentEntityId: THREAD_ID,
      initialEditNoteId: note?.noteId,
    });
    await logic.createNoteFromMessage(reply.id);
    expect(saveNote).toHaveBeenCalledTimes(1);
  });

  it("removes the note mark when the note save fails", async () => {
    const { logic, globalLogic } = await setup();
    await logic.loadThread(THREAD_ID);
    vi.spyOn(globalLogic, "saveNoteToPage").mockRejectedValue(
      new Error("Notes are offline"),
    );
    const reply = logic.state.messages.find(
      (message) => message.llmMessage?.role === "assistant",
    );
    if (!reply) throw new Error("Expected a reply");

    await expect(logic.createNoteFromMessage(reply.id)).rejects.toThrow(
      "Notes are offline",
    );
    expect(logic.state.responseNotesByMessageId).toEqual({});
  });

  it("does not save a user message as a note", async () => {
    const { logic, globalLogic } = await setup();
    await logic.loadThread(THREAD_ID);
    const saveNote = vi.spyOn(globalLogic, "saveNoteToPage");
    const userMessage = logic.state.messages.find(
      (message) => message.llmMessage?.role === "user",
    );
    if (!userMessage) throw new Error("Expected a user message");

    await logic.createNoteFromMessage(userMessage.id);

    expect(saveNote).not.toHaveBeenCalled();
  });
});

describe("AIChatLogic send errors", () => {
  it("shows and reports a send failure and lets the user dismiss it", async () => {
    const { logic, capturedErrors, uiErrors } = await setup();

    logic.handleSendMessageError(new Error("The provider is down"));

    expect({
      sendMessageError: logic.state.sendMessageError,
      loadState: logic.state.loadState,
      isStreaming: logic.state.isStreaming,
      uiErrors,
      contexts: capturedErrors.map((event) =>
        event.type === "captureError" ? event.options?.context : event.type,
      ),
    }).toMatchInlineSnapshot(`
      {
        "contexts": [
          "AI chat send message failure",
        ],
        "isStreaming": false,
        "loadState": "error",
        "sendMessageError": "The provider is down",
        "uiErrors": [
          "Failed to send AI chat message: The provider is down",
        ],
      }
    `);

    logic.dismissSendMessageError();
    expect(logic.state.sendMessageError).toBeNull();
  });
});
