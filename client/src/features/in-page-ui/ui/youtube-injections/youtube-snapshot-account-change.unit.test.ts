import { expect, it, onTestFinished, vi } from "vitest";
import {
  ONE_PIXEL_PNG,
  watchCloudCalls,
} from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  runOnTestServer,
  setupSharedContentScriptApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  createVideoPlayer,
  VIDEO_ID,
  waitUntil,
  WATCH_URL,
} from "./test-youtube-injection";
import { YouTubeInjectionLogic } from "./youtube-injection-logic";

runOnTestServer();

/** A snapshot whose picture is not ready. Only the video player is a double. */
async function setup() {
  const app = await setupSharedContentScriptApp({ url: WATCH_URL });
  for (const name of ["HTMLElement", "Node", "MutationObserver"] as const)
    vi.stubGlobal(name, window[name]);
  const { logic: globalLogic, uiServices } = app;
  const server = watchCloudCalls(app);
  const errors: string[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "showError") errors.push(event.message);
  });
  const video = {
    id: crypto.randomUUID(),
    type: "youtube",
    external_id: VIDEO_ID,
    url: WATCH_URL,
  };
  globalLogic.addContentEntitiesToCache([video as never]);
  globalLogic.setCurrentContentEntity(video.id);
  const player = createVideoPlayer();
  const screenshot = Promise.withResolvers<{
    base64: string;
    mimeType: string;
  }>();
  player.getScreenshot.mockReturnValueOnce(screenshot.promise);
  uiServices.video.findFirstVideoPlayer = async () => player;
  const injection = new YouTubeInjectionLogic({
    services: uiServices,
    storage: {},
    bgModules: app.bgModules,
    globalLogic,
    initialInputs: { events: globalLogic.events, viewerSourceUrl: WATCH_URL },
  } as never);
  onTestFinished(() => injection.cleanup());
  await injection.initialize();
  await waitUntil(() => injection.state.hasVideoPlayer);
  const snapshot = injection.takeSnapshot();
  await waitUntil(() => player.getScreenshot.mock.calls.length === 1);
  return {
    ...app,
    globalLogic,
    server,
    errors,
    snapshot,
    showPicture: () =>
      screenshot.resolve({
        base64: ONE_PIXEL_PNG.bytes,
        mimeType: ONE_PIXEL_PNG.mimeType,
      }),
  };
}

it("does not send a snapshot to an account that the page does not know yet", async () => {
  const { errors, second, server, showPicture, snapshot, switchTo } =
    await setup();

  await switchTo(second);
  showPicture();
  await snapshot;

  await expect
    .poll(() => errors)
    .toEqual([
      expect.stringMatching(
        /^Error uploading screenshot: Your account changed\./,
      ),
    ]);
  expect(await server.storedFiles(second.user.id)).toEqual([]);
});

it("stops a snapshot when the page gets the next account", async () => {
  const app = await setup();

  await app.switchTo(app.second);
  app.globalLogic.acceptAuthenticatedUser(app.secondUser);
  app.showPicture();
  await app.snapshot;

  expect(app.server.calls).toEqual([]);
  expect(app.errors).toEqual([]);
});
