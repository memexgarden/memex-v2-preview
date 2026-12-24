// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import type { YoutubeIframeApiPlayer } from "../../types";
import { VideoMiniPlayerLogic } from "./video-mini-player-logic";

const YOUTUBE_ID = "m_Pj7-q_P_Y";
type PlayerRequest = {
  options: { events: { onReady(event: { target: unknown }): void } };
};

/** The real Logic. The YouTube player and the owner of the caches are doubles. */
function setup({ userId = "user-1" }: { userId?: string } = {}) {
  const shown: ExtUIEvent[] = [];
  const events = new EventEmitter<ExtUIEvent>();
  events.listen((event) => void shown.push(event));
  const reports: ErrorHandlingBackgroundEvent[] = [];
  const errorEvents = new EventEmitter<ErrorHandlingBackgroundEvent>();
  errorEvents.listen((event) => void reports.push(event));
  const cached: ContentEntity[] = [];
  const player = {
    destroy: vi.fn(),
    getCurrentTime: () => 42,
    getVideoData: () => ({ title: "Talk", author: "Channel" }),
  };
  const answers = {
    player: async (): Promise<unknown> => player,
  };
  const requests: PlayerRequest[] = [];
  const deps = {
    services: {
      video: {
        createYoutubeIframeApiPlayer: (request: PlayerRequest) => {
          requests.push(request);
          return answers.player();
        },
      },
    },
    bgModules: { errorHandling: { events: errorEvents } },
    globalReader: {
      state: { user: userId ? { id: userId } : null, contentEntities: {} },
      getDefaultHighlightColor: () => 2,
      addContentEntitiesToCache: (entities: ContentEntity[]) =>
        void cached.push(...entities),
    },
    initialInputs: { events, youtubeId: YOUTUBE_ID },
  };
  const logic = new VideoMiniPlayerLogic(deps as never);
  logic.playerRef.current = document.createElement("div");
  onTestFinished(() => logic.cleanup());
  const open = async () => {
    await logic.initialize();
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    requests[0].options.events.onReady({
      target: player as unknown as YoutubeIframeApiPlayer,
    });
  };
  return { answers, cached, logic, open, player, reports, requests, shown };
}

describe("VideoMiniPlayerLogic", () => {
  it("puts the current time of the video in the last active editor", async () => {
    const { cached, logic, open, reports, shown } = setup();
    await open();
    await logic.addCurrentTimestampToLastActiveEditorForPlayer();

    const selector = cached.find((entity) => entity.type === "selector");
    expect(selector).toMatchObject({
      external_id: YOUTUBE_ID,
      start_time: 42,
      color: 2,
    });
    expect(shown).toEqual([
      expect.objectContaining({
        type: "editorCommandRequested",
        operations: [
          expect.objectContaining({ contentEntityId: selector?.id }),
          expect.objectContaining({ type: "focus" }),
        ],
      }),
    ]);
    expect(reports).toEqual([]);
  });

  it.each([
    { name: "without an account", userId: "", throws: false },
    { name: "when the player throws", userId: "user-1", throws: true },
  ])("shows and reports a lost timestamp, $name", async (testCase) => {
    const { logic, open, player, reports, shown } = setup(testCase);
    await open();
    if (testCase.throws) {
      player.getCurrentTime = () => {
        throw new Error("player is gone");
      };
    }

    await logic.addCurrentTimestampToLastActiveEditorForPlayer();

    expect(reports).toEqual([
      expect.objectContaining({
        type: "captureError",
        options: {
          context: "video-mini-player:add-timestamp",
          errorClass: "red",
        },
      }),
    ]);
    expect(shown).toEqual([
      expect.objectContaining({ type: "showError", errorCategory: "red" }),
    ]);
  });

  it("destroys a player that arrives after the mini player closes", async () => {
    const { answers, logic, player, reports, requests, shown } = setup();
    const late = Promise.withResolvers<unknown>();
    answers.player = () => late.promise;
    await logic.initialize();
    await vi.waitFor(() => expect(requests).toHaveLength(1));

    await logic.cleanup();
    late.resolve(player);

    await vi.waitFor(() => expect(player.destroy).toHaveBeenCalledOnce());
    expect(reports).toEqual([]);
    expect(shown).toEqual([]);
  });

  it("shows and reports a player that cannot load", async () => {
    const { answers, logic, reports, shown } = setup();
    const error = new Error("blocked");
    answers.player = () => Promise.reject(error);
    await logic.initialize();

    await vi.waitFor(() =>
      expect(reports).toEqual([
        {
          type: "captureError",
          error,
          options: {
            context: "video-mini-player:load-player",
            errorClass: "red",
          },
        },
      ]),
    );
    expect(shown).toEqual([
      {
        type: "showError",
        errorCategory: "red",
        message: "Could not load the YouTube player.",
      },
    ]);
  });
});
