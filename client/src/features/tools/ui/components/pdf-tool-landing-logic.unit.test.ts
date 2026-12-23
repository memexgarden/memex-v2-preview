import { afterEach, describe, expect, it, vi } from "vitest";
import { PdfToolLandingLogic } from "./pdf-tool-landing-logic";
import { createToolSession } from "./test-tool-session";

const PDF_URL = "https://example.com/paper.pdf";
const TOOL_PAGE = "https://memex.test/tools/pdf";

async function createLogic(
  importPdfUrl = vi.fn(async () => ({ libraryEntryId: "entry-1" })),
) {
  const session = createToolSession(TOOL_PAGE);
  const logic = new PdfToolLandingLogic({
    initialInputs: {
      window: session.window,
      loadWebPlatform: session.loadWebPlatform,
      importPdfUrl,
    },
  });
  await logic.initialize();
  logic.setUrl(PDF_URL);
  return { logic, session, importPdfUrl };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("PdfToolLandingLogic", () => {
  it("imports the PDF of a link and opens the reader", async () => {
    const { logic, session, importPdfUrl } = await createLogic();

    logic.submitUrl();
    await vi.waitFor(() => expect(logic.state.importState).toBe("success"));

    expect(session.bgModules.auth.ensureAnonymousUser).toHaveBeenCalledOnce();
    expect(importPdfUrl).toHaveBeenCalledExactlyOnceWith({
      url: PDF_URL,
      pageInteractions: session.bgModules.pageInteractions,
    });
    expect(session.window.location.href).toBe("/read/entry-1");
  });

  it("shows why the import failed", async () => {
    vi.spyOn(console, "error").mockReturnValue(undefined);
    const { logic, session } = await createLogic(
      vi.fn(async () => {
        throw new Error("No PDF at this link.");
      }),
    );

    logic.submitUrl();
    await vi.waitFor(() => expect(logic.state.importState).toBe("error"));

    expect(logic.state.importError).toBe("No PDF at this link.");
    expect(session.window.location.href).toBe(TOOL_PAGE);
  });

  it("finishes a started import after the page closes, without opening the reader", async () => {
    const { logic, session, importPdfUrl } = await createLogic();
    const platform = Promise.withResolvers<{
      bgModules: typeof session.bgModules;
    }>();
    session.loadWebPlatform.mockReturnValue(platform.promise);

    logic.submitUrl();
    await vi.waitFor(() =>
      expect(session.loadWebPlatform).toHaveBeenCalledOnce(),
    );
    await logic.cleanup();
    platform.resolve({ bgModules: session.bgModules });

    await vi.waitFor(() => expect(importPdfUrl).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve));
    expect(session.window.location.href).toBe(TOOL_PAGE);
  });
});
