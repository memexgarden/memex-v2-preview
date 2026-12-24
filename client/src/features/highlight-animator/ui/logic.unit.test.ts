// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { HighlightAnimatorLogic } from "./logic";

async function createLogic() {
  const logic = new HighlightAnimatorLogic({
    initialInputs: {
      publicOrigin: "https://memex.test",
      proxy: {
        fetchResource: vi.fn(async () => new Response("")),
        fetchFrameHtml: vi.fn(async () => new Response("<p>Page</p>")),
      },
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
});
