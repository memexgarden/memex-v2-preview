import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { setupSharedContentScriptApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { YouTubeInjectionLogic } from "./youtube-injection-logic";
import {
  addDesktopPlayer,
  createVideoPlayer,
  INTERFACE_VISIBLE_KEY,
  PLAYBACK_SPEED_KEY,
  WATCH_URL,
  waitUntil,
} from "./test-youtube-injection";

const SCREENSHOT = { base64: "c2hvdA==", mimeType: "image/png" };
const TIMEOUT_MS = 30_000;

/**
 * The real injection with the real app, Storage and database. The doubles are
 * the video element, the storage area of the browser and the image server.
 */
async function setup() {
  const app = await setupSharedContentScriptApp({ url: WATCH_URL });
  const { logic: globalLogic, services, webExtAPIs, cloud } = app;
  const page = window as unknown as Record<string, unknown>;
  vi.stubGlobal("HTMLElement", page.HTMLElement);
  vi.stubGlobal("MutationObserver", page.MutationObserver);
  // The test DOM decodes no image, so the server gets the original.
  vi.stubGlobal(
    "Image",
    class {
      onerror?: () => void;
      set src(_url: string) {
        queueMicrotask(() => this.onerror?.());
      }
    },
  );
  addDesktopPlayer();
  const player = createVideoPlayer();
  const uploads: unknown[] = [];
  const server = { beforeUpload: async (): Promise<void> => {} };
  cloud.setMockResponse("upload-image", async (input: { id: string }) => {
    await server.beforeUpload();
    uploads.push(input);
    return { entity: { contentEntityId: input.id, type: "image" } };
  });
  const emitted: ExtUIEvent[] = [];
  globalLogic.events.listen((event) => {
    emitted.push(event as ExtUIEvent);
  });
  const logic = new YouTubeInjectionLogic({
    services: {
      ...services,
      video: { findFirstVideoPlayer: async () => player },
    },
    storage: {},
    bgModules: globalLogic["deps"].bgModules,
    globalLogic,
    initialInputs: { events: globalLogic.events, viewerSourceUrl: WATCH_URL },
  } as never);
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  await waitUntil(() => logic.state.hasVideoPlayer);
  return {
    logic,
    player,
    server,
    uploads,
    browserStorage: webExtAPIs.storage.local,
    loseExtension: () => {
      webExtAPIs.runtime.getManifest = () => {
        throw new Error("Extension context invalidated.");
      };
    },
    signInAsAnotherUser: () =>
      globalLogic.acceptAuthenticatedUser(app.secondUser),
    selectors: () =>
      Object.values(globalLogic.state.contentEntities).filter(
        (entity) => entity.type === "selector",
      ),
    opened: () => emitted.filter((event) => event.type === "sidebarOpen"),
    shown: () =>
      emitted.flatMap((event) =>
        event.type === "showError" ? [event.message] : [],
      ),
    captured: () =>
      app.capturedErrors.flatMap((event) =>
        event.type === "captureError" ? [event.options?.context] : [],
      ),
  };
}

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
      const { logic, browserStorage, shown, captured } = await setup();
      const reached = Promise.withResolvers<void>();
      const write = Promise.withResolvers<void>();
      const store = browserStorage.set.bind(browserStorage);
      browserStorage.set = (async (values: Record<string, unknown>) => {
        if (!(key in values)) return store(values);
        reached.resolve();
        return write.promise;
      }) as typeof browserStorage.set;

      change(logic);
      await reached.promise;
      await logic.cleanup();
      write.reject(new Error("QUOTA_BYTES quota exceeded"));

      await vi.waitFor(() =>
        expect(captured()).toEqual(["youtube-save-player-settings"]),
      );
      expect(shown()).toEqual([
        "Could not save the Memex YouTube player settings.",
      ]);
    },
    TIMEOUT_MS,
  );
});

describe("YouTube snapshot", () => {
  it(
    "uploads the image of the screenshot",
    async () => {
      const { logic, uploads, opened, shown } = await setup();

      await logic.takeSnapshot();

      await vi.waitFor(() => expect(uploads).toHaveLength(1));
      expect(opened()).toHaveLength(1);
      expect(shown()).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    "adds nothing when another user signs in during the screenshot",
    async () => {
      const { logic, player, ...app } = await setup();
      const screenshot = Promise.withResolvers<typeof SCREENSHOT | null>();
      player.getScreenshot.mockReturnValueOnce(screenshot.promise);

      const snapshot = logic.takeSnapshot();
      app.signInAsAnotherUser();
      screenshot.resolve(SCREENSHOT);
      await snapshot;

      expect(app.opened()).toEqual([]);
      expect(app.selectors()).toEqual([]);
      expect(app.uploads).toEqual([]);
      expect(app.captured()).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    "reports a failed screenshot one time",
    async () => {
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
    },
    TIMEOUT_MS,
  );

  it(
    "reports a refused upload one time, also after the injection closes",
    async () => {
      const { logic, server, opened, shown, captured } = await setup();
      const reached = Promise.withResolvers<void>();
      const answer = Promise.withResolvers<void>();
      server.beforeUpload = () => {
        reached.resolve();
        return answer.promise;
      };

      await logic.takeSnapshot();
      expect(opened()).toHaveLength(1);
      await reached.promise;
      await logic.cleanup();
      answer.reject(new Error("offline"));

      await vi.waitFor(() =>
        expect(captured()).toContain("youtube-upload-screenshot"),
      );
      expect(
        captured().filter((name) => name === "youtube-upload-screenshot"),
      ).toHaveLength(1);
      expect(shown()).toEqual([
        expect.stringContaining("Error uploading screenshot: "),
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "asks for a reload when an upload fails in a tab without its extension",
    async () => {
      const { logic, server, loseExtension, shown } = await setup();
      server.beforeUpload = () =>
        Promise.reject(new Error("Extension context invalidated."));
      loseExtension();

      await logic.takeSnapshot();

      await vi.waitFor(() =>
        expect(shown()).toEqual([
          "Memex was updated or removed. Reload the page and try again.",
        ]),
      );
    },
    TIMEOUT_MS,
  );
});

describe("YouTube notes and summaries", () => {
  const actions = [
    {
      name: "note",
      run: (logic: YouTubeInjectionLogic) => logic.addNoteFromRange(),
      context: "youtube-add-note",
      message: "Could not add the video timestamp. Try again.",
    },
    {
      name: "summary",
      run: (logic: YouTubeInjectionLogic) => logic.summarizeVideo(),
      context: "youtube-summarize-video",
      message: "Could not open the video summary. Try again.",
    },
  ];

  it.each(actions)(
    "reports a failed $name one time",
    async ({ run, context, message }) => {
      const { logic, player, opened, shown, captured } = await setup();
      logic.updateRange([10, 20]);
      player.getVideoUrl.mockImplementationOnce(() => {
        throw new Error("The player is gone.");
      });

      await run(logic);

      await vi.waitFor(() => expect(captured()).toEqual([context]));
      expect(shown()).toEqual([message]);
      expect(opened()).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it.each(actions)(
    "opens no $name for another user who signs in during the wait",
    async ({ run }) => {
      const { logic, ...app } = await setup();
      logic.updateRange([10, 20]);

      const action = run(logic);
      app.signInAsAnotherUser();
      await action;

      expect(app.opened()).toEqual([]);
      expect(app.selectors()).toEqual([]);
      expect(app.captured()).toEqual([]);
    },
    TIMEOUT_MS,
  );
});
