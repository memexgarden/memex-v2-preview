// @vitest-environment happy-dom
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import * as contentIdPolicy from "@app/common/features/core/utils/content/content-id-policy";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { CoreBackgroundModules } from "@/features/core/live/background-worker/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import {
  buildPageEntity,
  buildTestUser,
  setupGlobalUILogicTest,
} from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import { createTestImageSupportBackground } from "@/features/images/logic/test-image-support-background";
import { YouTubeInjectionLogic } from "./youtube-injection-logic";
import {
  addDesktopPlayer,
  clearDocument,
  createVideoPlayer,
  deferred,
  INTERFACE_VISIBLE_KEY,
  PLAYBACK_SPEED_KEY,
  VIDEO_ID,
  WATCH_URL,
  waitUntil,
} from "./test-youtube-injection";

vi.mock("@app/common/features/core/utils/content/content-id-policy", {
  spy: true,
});

const VIDEO = buildPageEntity("video-1", {
  type: "youtube",
  external_id: VIDEO_ID,
  url: WATCH_URL,
} as never);
const SCREENSHOT = { base64: "c2hvdA==", mimeType: "image/png" };

/**
 * The real injection, global UI Logic and image Logic. The doubles are the
 * video element, the browser storage of the settings and the Memex server.
 */
async function setup(answerUpload?: () => Promise<unknown>) {
  addDesktopPlayer();
  const images = createTestImageSupportBackground({ answer: answerUpload });
  const settings = {
    getLocalSetting: vi.fn(async () => undefined),
    setLocalSetting: vi.fn(async (_key: string, _value: unknown) => undefined),
  };
  const youtubeTranscripts = {
    setPagePlaybackRate: vi.fn(async (_rate: number) => undefined),
  };
  const module = (remoteInterface: object) => ({
    events: new EventEmitter(),
    remoteInterface,
  });
  const { globalLogic, services, bgModules, capturedErrors } =
    await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      modules: {
        imageSupport: images.logic,
        settings: module(settings),
        youtubeTranscripts: module(youtubeTranscripts),
        errorHandling: module({}),
        onboarding: module({}),
      } as unknown as CoreBackgroundModules,
    });
  // The content script adds this to the global UI Logic of the options page.
  Object.assign(globalLogic, {
    generateImageContentId: async (bytesBase64: string) =>
      contentIdPolicy.mapImageContentIdDeterministic({ bytesBase64 }),
  });
  globalLogic.addContentEntitiesToCache([VIDEO]);
  globalLogic.activateViewerContent(VIDEO.id, { readyForStorageOps: true });
  const player = createVideoPlayer();
  services.video.findFirstVideoPlayer = async () => player;
  const emitted: ExtUIEvent[] = [];
  globalLogic.events.listen((event) => {
    emitted.push(event);
  });
  const logic = new YouTubeInjectionLogic({
    services,
    storage: {},
    bgModules,
    globalLogic,
    initialInputs: { events: globalLogic.events, viewerSourceUrl: WATCH_URL },
  } as never);
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  await waitUntil(() => logic.state.hasVideoPlayer);
  return {
    logic,
    player,
    settings,
    images: images.images,
    signInAsAnotherUser: () =>
      globalLogic.acceptAuthenticatedUser(buildTestUser({ id: "user-2" })),
    cachedTypes: () =>
      Object.values(globalLogic.state.contentEntities ?? {}).map(
        (entity) => entity.type,
      ),
    opened: () => emitted.filter((event) => event.type === "sidebarOpen"),
    shown: () =>
      emitted.flatMap((event) =>
        event.type === "showError" ? [event.message] : [],
      ),
    captured: () =>
      capturedErrors.flatMap((event) =>
        event.type === "captureError" ? [event.options?.context] : [],
      ),
  };
}

function holdSelectorId() {
  const id = deferred<string>();
  vi.mocked(
    contentIdPolicy.mapUserTimedSelectorContentIdDeterministic,
  ).mockReturnValueOnce(id.promise);
  return id;
}

afterEach(() => {
  clearDocument();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("YouTube player setting saves", () => {
  it.each([
    {
      name: "playback speed",
      key: PLAYBACK_SPEED_KEY,
      change: (logic: YouTubeInjectionLogic) => logic.setPlaybackSpeed(1.5),
    },
    {
      name: "interface visibility",
      key: INTERFACE_VISIBLE_KEY,
      change: (logic: YouTubeInjectionLogic) => logic.toggleInterface(),
    },
  ])(
    "reports a failed $name save one time, also after the injection closes",
    async ({ key, change }) => {
      const { logic, settings, shown, captured } = await setup();
      const save = deferred<undefined>();
      settings.setLocalSetting.mockReturnValueOnce(save.promise);

      change(logic);
      await vi.waitFor(() =>
        expect(settings.setLocalSetting).toHaveBeenCalledOnce(),
      );
      expect(settings.setLocalSetting.mock.calls[0][0]).toBe(key);
      await logic.cleanup();
      save.reject(new Error("QUOTA_BYTES quota exceeded"));

      await vi.waitFor(() =>
        expect(captured()).toEqual(["youtube-save-player-settings"]),
      );
      expect(shown()).toEqual([
        "Could not save the Memex YouTube player settings.",
      ]);
    },
  );
});

describe("YouTube snapshot", () => {
  it("stores the image for the user who took the screenshot", async () => {
    const { logic, images, opened, shown } = await setup();

    await logic.takeSnapshot();

    await vi.waitFor(() => expect(images.size).toBe(1));
    expect(opened()).toHaveLength(1);
    expect(shown()).toEqual([]);
  });

  it("adds nothing when another user signs in during the screenshot", async () => {
    const { logic, player, images, opened, cachedTypes, ...app } =
      await setup();
    const screenshot = deferred<typeof SCREENSHOT | null>();
    player.getScreenshot.mockReturnValueOnce(screenshot.promise);

    const snapshot = logic.takeSnapshot();
    app.signInAsAnotherUser();
    screenshot.resolve(SCREENSHOT);
    await snapshot;

    expect(opened()).toEqual([]);
    expect(cachedTypes()).not.toContain("selector");
    expect(images.size).toBe(0);
    expect(app.captured()).toEqual([]);
  });

  it("reports a failed screenshot one time", async () => {
    const { logic, player, shown, captured } = await setup();
    player.getScreenshot.mockRejectedValueOnce(
      new DOMException("The canvas has been tainted.", "SecurityError"),
    );

    await logic.takeSnapshot();

    await vi.waitFor(() =>
      expect(captured()).toEqual(["youtube-take-snapshot"]),
    );
    expect(shown()).toEqual([
      "Could not take the screenshot. Please try again.",
    ]);
    expect(logic.state.takeSnapshotLoadState).toBe("error");
  });

  it("reports a refused upload one time, also after the injection closes", async () => {
    const answer = deferred<never>();
    const { logic, opened, shown, captured } = await setup(
      () => answer.promise,
    );

    await logic.takeSnapshot();
    expect(opened()).toHaveLength(1);
    await logic.cleanup();
    answer.reject(new Error("offline"));

    await vi.waitFor(() =>
      expect(captured()).toEqual(["youtube-upload-screenshot"]),
    );
    expect(shown()).toEqual([
      expect.stringContaining("Error uploading screenshot: "),
    ]);
  });
});

describe("YouTube notes and summaries", () => {
  it.each([
    {
      name: "note",
      run: (logic: YouTubeInjectionLogic) => logic.addNoteFromRange(),
      context: "youtube-add-note",
      message: "Failed to add video timestamp: no digest",
    },
    {
      name: "summary",
      run: (logic: YouTubeInjectionLogic) => logic.summarizeVideo(),
      context: "youtube-summarize-video",
      message: "Could not open the video summary. Please try again.",
    },
  ])(
    "reports a failed $name one time and drops it for another user",
    async ({ run, context, message }) => {
      const { logic, opened, cachedTypes, shown, captured, ...app } =
        await setup();
      logic.updateRange([10, 20]);
      const failing = holdSelectorId();
      const failed = run(logic);
      failing.reject(new Error("no digest"));
      await failed;
      await vi.waitFor(() => expect(captured()).toEqual([context]));
      expect(shown()).toEqual([message]);

      const id = holdSelectorId();
      const late = run(logic);
      app.signInAsAnotherUser();
      id.resolve("selector-1");
      await late;

      expect(opened()).toEqual([]);
      expect(cachedTypes()).not.toContain("selector");
      expect(captured()).toEqual([context]);
    },
  );
});
