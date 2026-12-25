// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { VideoService } from "@/features/video/services/video-service";
import { createReferenceMediaNavigation } from "./reference-navigation";
import {
  YoutubeReferencePillLogic,
  type YoutubeReferencePillInputs,
} from "./youtube-reference-pill-logic";

const PAGE_ID = "0b8f0c52-93f5-4a53-8f0e-1f6c2f4f7a21";

afterEach(() => document.body.replaceChildren());

/** A pill for a time of the video on this page. The page has a real video element. */
function setup() {
  const video = document.createElement("video");
  document.body.append(video);
  const captured: ErrorHandlingBackgroundEvent[] = [];
  const errorEvents = new EventEmitter<ErrorHandlingBackgroundEvent>();
  errorEvents.listen((event) => void captured.push(event));
  const shown: ExtUIEvent[] = [];
  const events = new EventEmitter<ExtUIEvent>();
  events.listen((event) => void shown.push(event));
  const logic = new YoutubeReferencePillLogic({
    initialInputs: {
      editor: { view: { dom: document.createElement("div") } },
      nodeAttrs: {},
      contentEntity: { target_id: PAGE_ID },
      currentContentId: PAGE_ID,
      navigation: createReferenceMediaNavigation({
        state: {},
        events,
        openVideoMiniPlayer: async () => undefined,
      } as never),
      services: { video: new VideoService() },
      bgModules: { errorHandling: { events: errorEvents } },
    } as unknown as YoutubeReferencePillInputs,
  });
  const click = () =>
    logic.seekToTime(new MouseEvent("click") as never, "42.7");
  return { video, captured, shown, click };
}

it("moves the video of the page to the time of the pill", async () => {
  const { video, captured, shown, click } = setup();

  await click();

  expect(video.currentTime).toBe(42);
  expect([...captured, ...shown]).toEqual([]);
});

it("shows and reports a video that refuses the time", async () => {
  const { video, captured, shown, click } = setup();
  const error = new Error("The video has no source");
  Object.defineProperty(video, "currentTime", {
    set: () => {
      throw error;
    },
  });

  await click();

  expect(shown).toEqual([
    {
      type: "showError",
      errorCategory: "red",
      message: "Could not open this video segment.",
    },
  ]);
  expect(captured).toEqual([
    {
      type: "captureError",
      error,
      options: {
        context: "reference-pill-seek-transcript",
        errorClass: "red",
      },
    },
  ]);
});
