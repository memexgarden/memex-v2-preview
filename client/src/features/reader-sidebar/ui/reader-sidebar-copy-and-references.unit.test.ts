// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseTimestamp } from "@app/common/features/core/utils/format-time";
import { toastManager } from "@/features/core/ui/coss/toast";
import { getTranscriptionProgressView } from "../utils/transcription-labels";
import {
  YOUTUBE_ENTITY,
  YOUTUBE_URL,
  YOUTUBE_VIDEO_ID,
  youtubeResult,
} from "./test-reader-sidebar-fixtures";
import instagramTranscriptJson from "../../../../../server/database/seed/object-storage/content-bodies/f7b5c5e9-9a24-576b-93b2-644bfb92af65/transcript/b28fd7bc460a05af2cb4aa7b4c4780dc0e04908e2336063439abb387c45d8bea.json";
import youtubeTranscriptJson from "../../../../../server/database/seed/object-storage/content-bodies/05748175-a66b-5466-953d-69a9803c324f/transcript/da9f6b5454a8c616a34752d7f60090f3579dd0ca92005b72b469d41385ca2ddf.json";
import { createReaderSidebar } from "./test-reader-sidebar";

const YOUTUBE_TRANSCRIPT = youtubeTranscriptJson.en;
const REEL_TRANSCRIPT = instagramTranscriptJson.en;

afterEach(() => {
  vi.restoreAllMocks();
});
describe("ReaderSidebarLogic copy", () => {
  async function loadedYoutubeSidebar() {
    const sidebar = createReaderSidebar({
      readerContent: {
        type: "youtube-transcript",
        videoId: YOUTUBE_VIDEO_ID,
        sourceUrl: YOUTUBE_URL,
      },
    });
    sidebar.youtubeTranscripts.fetchTranscript.mockResolvedValue(
      youtubeResult(YOUTUBE_TRANSCRIPT),
    );
    await sidebar.logic.initialize();
    return sidebar;
  }

  it("copies the selected sections as Markdown links to their time", async () => {
    const sidebar = await loadedYoutubeSidebar();
    const [first, second] = sidebar.logic.state.transcript ?? [];

    await sidebar.logic.copyReaderContent("markdown", [first, second]);

    const secondSeconds = Math.floor(parseTimestamp(String(second.offset)));
    expect(secondSeconds).toBeGreaterThan(0);
    expect(sidebar.copiedTexts).toEqual([
      `- [${first.offset}](${YOUTUBE_URL}&t=0s) ${first.text}\n` +
        `- [${second.offset}](${YOUTUBE_URL}&t=${secondSeconds}s) ${second.text}`,
    ]);
    expect(sidebar.logic.state.copyState).toBe("success");
  });

  it("links a section to its whole second", async () => {
    const sidebar = await loadedYoutubeSidebar();
    // The second seeded caption starts at 15.964 seconds.
    const caption = {
      ...YOUTUBE_TRANSCRIPT[1],
      start: YOUTUBE_TRANSCRIPT[1].offset,
    };

    await sidebar.logic.copyReaderContent("markdown", [caption]);

    expect(sidebar.copiedTexts).toEqual([
      `- [${caption.offset}](${YOUTUBE_URL}&t=15s) ${caption.text}`,
    ]);
  });

  it("copies the whole transcript as escaped HTML", async () => {
    const sidebar = await loadedYoutubeSidebar();
    const transcript = sidebar.logic.state.transcript ?? [];

    await sidebar.logic.copyReaderContent("html");

    const html = sidebar.copiedTexts[0];
    expect(html.startsWith("<ul><li>")).toBe(true);
    expect(html.match(/<li>/g)).toHaveLength(transcript.length);
    // The seeded transcript quotes a speaker with ">>".
    expect(html).toContain("&gt;&gt;");
    expect(html).not.toContain(">> ");
    expect(html).toContain(`<a href="${YOUTUBE_URL}&amp;t=0s">`);
  });

  it("copies rich text with HTML and the Markdown as plain text", async () => {
    const sidebar = await loadedYoutubeSidebar();
    const [first] = sidebar.logic.state.transcript ?? [];

    await sidebar.logic.copyReaderContent("rich-text", [first]);

    expect(sidebar.copiedRichItems).toHaveLength(1);
    const item = sidebar.copiedRichItems[0];
    expect(await item["text/plain"].text()).toBe(
      `- [${first.offset}](${YOUTUBE_URL}&t=0s) ${first.text}`,
    );
    expect(await item["text/html"].text()).toContain(
      `<a href="${YOUTUBE_URL}&amp;t=0s">${first.offset}</a>`,
    );
  });

  it("copies the plain text of text content", async () => {
    const sidebar = createReaderSidebar({
      readerContent: {
        type: "text",
        title: "Mixing onion and garlic will…",
        text: REEL_TRANSCRIPT[0].text,
      },
    });
    await sidebar.logic.initialize();

    await sidebar.logic.copyReaderContent("markdown");

    expect(sidebar.copiedTexts).toEqual([REEL_TRANSCRIPT[0].text]);
  });

  it("reports a section that cannot be formatted and tells the user", async () => {
    const sidebar = await loadedYoutubeSidebar();
    const toast = vi.spyOn(toastManager, "add");
    const [first] = sidebar.logic.state.transcript ?? [];

    await sidebar.logic.copyReaderContent("html", [
      { ...first, text: undefined as never },
    ]);

    expect(sidebar.copiedTexts).toEqual([]);
    expect(sidebar.capturedErrors).toMatchObject([
      {
        type: "captureError",
        options: { context: "reader-sidebar:copy-content" },
      },
    ]);
    expect(toast).toHaveBeenCalledWith({
      type: "error",
      title: "Could not copy reader content",
    });
  });

  it("reports a failed copy and tells the user", async () => {
    const sidebar = await loadedYoutubeSidebar();
    const toast = vi.spyOn(toastManager, "add");
    sidebar.browserClipboard.writeText.mockRejectedValue(
      new Error("Document is not focused"),
    );

    await sidebar.logic.copyReaderContent("markdown");

    expect(sidebar.logic.state.copyState).toBe("error");
    expect(sidebar.capturedErrors).toMatchObject([
      {
        type: "captureError",
        options: { context: "reader-sidebar:copy-content" },
      },
    ]);
    expect(toast).toHaveBeenCalledWith({
      type: "error",
      title: "Could not copy reader content",
    });
  });
});

describe("ReaderSidebarLogic transcript references", () => {
  it("adds transcript sections to the chat as cached selectors", async () => {
    const sidebar = createReaderSidebar({
      readerContent: {
        type: "youtube-transcript",
        videoId: YOUTUBE_VIDEO_ID,
        sourceUrl: YOUTUBE_URL,
      },
    });
    sidebar.youtubeTranscripts.fetchTranscript.mockResolvedValue(
      youtubeResult(YOUTUBE_TRANSCRIPT),
    );
    await sidebar.logic.initialize();
    const transcript = sidebar.logic.state.transcript ?? [];
    const second = transcript[1];

    await sidebar.logic.addTranscriptSegmentsAsReferences([second]);

    const [command] = sidebar.eventsOfType("editorCommandRequested");
    expect(command).toMatchObject({
      target: "agent-chat",
      routing: "last-active-editor",
    });
    const operations = "operations" in command ? command.operations : [];
    expect(operations).toHaveLength(2);
    expect(operations[1]).toEqual({
      type: "focus",
      mode: "focusEndWithoutHostScroll",
      force: true,
    });
    const insert = operations[0];
    expect(insert).toMatchObject({
      type: "insertReference",
      contentEntity: {
        type: "selector",
        selector_type: "transcript_chunk",
        target_id: YOUTUBE_ENTITY.id,
        external_id: YOUTUBE_VIDEO_ID,
        index: 1,
        end_time: expect.any(Number),
        text: second.text,
      },
    });
    const selectorId =
      insert.type === "insertReference" ? insert.contentEntityId : "";
    expect(sidebar.globalState.contentEntities[selectorId]).toMatchObject({
      id: selectorId,
      selector_type: "transcript_chunk",
    });
    expect(sidebar.logic.state.addReferencesState).toBe("success");
  });

  it("warns and fails when a section is no longer loaded", async () => {
    const sidebar = createReaderSidebar({
      readerContent: { type: "youtube-transcript", videoId: YOUTUBE_VIDEO_ID },
    });
    sidebar.youtubeTranscripts.fetchTranscript.mockResolvedValue(
      youtubeResult(YOUTUBE_TRANSCRIPT),
    );
    await sidebar.logic.initialize();

    await expect(
      sidebar.logic.addTranscriptSegmentsAsReferences([
        { offset: "99:00", duration: 1, text: REEL_TRANSCRIPT[0].text },
      ]),
    ).rejects.toThrow("Transcript segment is no longer loaded");

    expect(sidebar.eventsOfType("showError")).toEqual([
      {
        type: "showError",
        errorCategory: "red",
        message:
          "Could not add this transcript reference. Reload the page and try again.",
      },
    ]);
    expect(sidebar.eventsOfType("editorCommandRequested")).toEqual([]);
    expect(sidebar.logic.state.addReferencesState).toBe("error");
  });
});

describe("getTranscriptionProgressView", () => {
  it("describes each transcription stage", () => {
    expect(
      getTranscriptionProgressView({
        stage: "downloading",
        completedChunks: 0,
        totalChunks: null,
      }),
    ).toEqual({ label: "Downloading video…", progressPercent: null });
    expect(
      getTranscriptionProgressView({
        stage: "transcribing",
        completedChunks: 4,
        totalChunks: 3,
      }),
    ).toEqual({
      label: "Transcribing… 3 of 3 parts done",
      progressPercent: 100,
    });
    expect(
      getTranscriptionProgressView({
        stage: "transcribing",
        completedChunks: 0,
        totalChunks: 1,
      }),
    ).toEqual({ label: "Transcribing…", progressPercent: 0 });
    expect(
      getTranscriptionProgressView({
        stage: "identifying-speakers",
        completedChunks: 3,
        totalChunks: 3,
      }),
    ).toEqual({ label: "Identifying speakers…", progressPercent: 100 });
    expect(
      getTranscriptionProgressView({
        stage: null,
        completedChunks: 0,
        totalChunks: null,
      }),
    ).toEqual({ label: "Preparing transcript…", progressPercent: null });
  });
});
