// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { HighlightProxyService } from "../services/highlight-proxy-service";
import { HighlightAnimatorLogic } from "./logic";

async function createLogic(
  fetchFrameHtml = async () => new Response("<p>Page</p>"),
) {
  const logic = new HighlightAnimatorLogic({
    initialInputs: {
      publicOrigin: "https://memex.test",
      proxy: new HighlightProxyService({ fetch: fetchFrameHtml }),
      exportMedia: {
        getSupportedVideoMimeType: (format) =>
          format === "webm" ? "video/webm" : null,
        loadImage: vi.fn(),
        recordCanvas: vi.fn(),
      },
    },
  });
  await logic.initialize();
  await vi.waitFor(() =>
    expect(logic.state.loadVideoSupportState).toBe("success"),
  );
  return logic;
}

describe("HighlightAnimatorLogic", () => {
  it("offers only the video formats that the browser can record", async () => {
    const logic = await createLogic();

    expect(logic.state.videoSupport).toEqual({ webm: true, mp4: false });
    await logic.exportAnimation("mp4");
    expect(logic.state.exportState).toBe("pristine");
  });

  it("shows why an export failed", async () => {
    const logic = await createLogic();
    logic.surfaceRef.current = document.createElement("div");
    logic.setUrlInput("example.com");
    logic.loadUrl();

    await logic.exportAnimation("png");

    expect(logic.state).toMatchObject({
      exportState: "error",
      exportError: "Load a page before exporting.",
    });
  });

  it.each([
    {
      page: "a page",
      fetchFrameHtml: async () => new Response("<p>Page</p>"),
      expected: { frameLoadState: "success", proxyFrameHtml: "<p>Page</p>" },
    },
    {
      page: "the refusal of the proxy",
      fetchFrameHtml: async () => new Response("Blocked", { status: 403 }),
      expected: { frameLoadState: "error", frameLoadError: "Blocked" },
    },
    {
      page: "a lost connection",
      fetchFrameHtml: () => Promise.reject(new Error("offline")),
      expected: { frameLoadState: "error", frameLoadError: "offline" },
    },
  ])("shows $page", async ({ fetchFrameHtml, expected }) => {
    const logic = await createLogic(fetchFrameHtml);

    logic.setUrlInput("example.com");
    logic.loadUrl();

    await vi.waitFor(() => expect(logic.state).toMatchObject(expected));
  });
});
