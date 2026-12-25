// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import {
  buildTestUser,
  setupGlobalUILogicTest,
} from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import type { YoutubeIframeApiPlayer } from "../../types";
import { openErrorBox } from "@/features/in-page-ui/ui/error-box/test-error-box";
import { VideoMiniPlayerLogic } from "./video-mini-player-logic";

const YOUTUBE_ID = "m_Pj7-q_P_Y";
type PlayerRequest = {
  options: { events: { onReady(event: { target: unknown }): void } };
};

/** The real Logic with the real global state. The YouTube player is a double. */
async function setup({ signedIn = true }: { signedIn?: boolean } = {}) {
  const shown: ExtUIEvent[] = [];
  const events = new EventEmitter<ExtUIEvent>();
  events.listen((event) => void shown.push(event));
  const player = {
    destroy: vi.fn(),
    getCurrentTime: () => 42,
    getVideoData: () => ({ title: "Talk", author: "Channel" }),
  };
  const answers = {
    player: async (): Promise<unknown> => player,
  };
  const requests: PlayerRequest[] = [];
  const { globalLogic, services, bgModules, capturedErrors } =
    await setupGlobalUILogicTest({
      initialUser: signedIn ? buildTestUser() : undefined,
    });
  const logic = new VideoMiniPlayerLogic({
    services: {
      ...services,
      video: {
        createYoutubeIframeApiPlayer: (request: PlayerRequest) => {
          requests.push(request);
          return answers.player();
        },
      },
    },
    bgModules,
    globalReader: globalLogic.reader,
    initialInputs: { events, youtubeId: YOUTUBE_ID },
  } as unknown as ConstructorParameters<typeof VideoMiniPlayerLogic>[0]);
  const selectors = () =>
    Object.values(globalLogic.state.contentEntities).filter(
      ({ type }) => type === "selector",
    );
  logic.playerRef.current = document.createElement("div");
  onTestFinished(() => logic.cleanup());
  const open = async () => {
    await logic.initialize();
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    requests[0].options.events.onReady({
      target: player as unknown as YoutubeIframeApiPlayer,
    });
  };
  return {
    answers,
    events,
    logic,
    open,
    player,
    reports: capturedErrors,
    requests,
    selectors,
    shown,
  };
}

describe("VideoMiniPlayerLogic", () => {
  it("puts the current time of the video in the last active editor", async () => {
    const { logic, open, reports, selectors, shown } = await setup();
    await open();
    await logic.addCurrentTimestampToLastActiveEditorForPlayer();

    const [selector] = selectors();
    expect(selector).toMatchObject({
      external_id: YOUTUBE_ID,
      start_time: 42,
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
    { name: "without an account", signedIn: false, throws: false },
    { name: "when the player throws", signedIn: true, throws: true },
  ])("shows and reports a lost timestamp once, $name", async (testCase) => {
    const { events, logic, open, player, reports } = await setup(testCase);
    await open();
    const errors = await openErrorBox(events);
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
    expect(logic.state.addTimestampState).toBe("error");
    expect(errors()).toEqual(["Could not add the video timestamp. Try again."]);
  });

  it("shows an error when the player gives no current time", async () => {
    const { events, logic, open, player } = await setup();
    await open();
    player.getCurrentTime = () => Number.NaN;
    const errors = await openErrorBox(events);

    await logic.addCurrentTimestampToLastActiveEditorForPlayer();

    expect(errors()).toEqual(["Could not add the video timestamp. Try again."]);
  });

  it("destroys a player that arrives after the mini player closes", async () => {
    const { answers, logic, player, reports, requests, shown } = await setup();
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
    const { answers, logic, reports, shown } = await setup();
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
