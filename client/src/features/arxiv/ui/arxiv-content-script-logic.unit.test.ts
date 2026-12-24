// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://arxiv.org/abs/2401.00001"}
import { afterEach, expect, it, vi } from "vitest";
import { ArxivContentScriptLogic } from "./arxiv-content-script-logic";

const DOWNLOAD_LIST = `
  <ul><li><a class="abs-button download-pdf" href="/pdf/2401.00001">View PDF</a></li></ul>`;

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

function setup() {
  document.body.innerHTML = DOWNLOAD_LIST;
  const saveContentEntity = vi.fn().mockResolvedValue({ id: "row-1" });
  const logic = new ArxivContentScriptLogic({
    document,
    bgModules: { pageInteractions: { saveContentEntity } },
  } as unknown as ConstructorParameters<typeof ArxivContentScriptLogic>[0]);
  return { logic, saveContentEntity };
}

const labels = () =>
  Array.from(document.querySelectorAll("li a"), (link) => link.textContent);
const ALL_LABELS = ["View PDF", "Save to Memex", "View in Memex"];

it("adds its buttons at the start, one time also after a restart", async () => {
  const { logic, saveContentEntity } = setup();
  expect(labels()).toEqual(["View PDF"]);

  await logic.initialize();
  expect(labels()).toEqual(ALL_LABELS);

  await logic.cleanup();
  await logic.initialize();
  expect(labels()).toEqual(ALL_LABELS);

  document.querySelector<HTMLElement>(".memex-arxiv-save-button")!.click();
  expect(saveContentEntity.mock.calls).toEqual([
    [{ data: { url: "https://arxiv.org/pdf/2401.00001" } }],
  ]);
  await logic.cleanup();
});

it("waits for a page that still loads, until the stop", async () => {
  vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
  const { logic } = setup();
  const pageIsReady = () =>
    document.dispatchEvent(new Event("DOMContentLoaded"));

  await logic.initialize();
  await logic.cleanup();
  pageIsReady();
  expect(labels()).toEqual(["View PDF"]);

  await logic.initialize();
  expect(labels()).toEqual(["View PDF"]);
  pageIsReady();
  expect(labels()).toEqual(ALL_LABELS);
  await logic.cleanup();
});

function setupFailures(failure: Promise<unknown>) {
  document.body.innerHTML = DOWNLOAD_LIST;
  const reported: unknown[] = [];
  const logic = new ArxivContentScriptLogic({
    document,
    getServices: () => ({ logger: { error: vi.fn() } }),
    bgModules: {
      pageInteractions: { saveContentEntity: () => failure },
      webExtension: { openTab: () => failure },
      errorHandling: {
        events: { emitDetached: (event: unknown) => reported.push(event) },
      },
    },
  } as unknown as ConstructorParameters<typeof ArxivContentScriptLogic>[0]);
  return { logic, reported };
}

const report = (error: Error, context: string) => ({
  type: "captureError",
  error,
  options: { context, errorClass: "yellow" },
});

it("reports a save that fails after the stop and offers it again", async () => {
  const save = Promise.withResolvers<unknown>();
  const { logic, reported } = setupFailures(save.promise);
  await logic.initialize();
  const button = document.querySelector<HTMLElement>(
    ".memex-arxiv-save-button",
  )!;
  button.click();
  expect(button.getAttribute("aria-busy")).toBe("true");
  await logic.cleanup();
  const error = new Error("offline");

  save.reject(error);

  await vi.waitFor(() => expect(button.hasAttribute("aria-busy")).toBe(false));
  expect(button.textContent).toBe("Save failed. Try again");
  expect(reported).toEqual([report(error, "arxiv-save-pdf")]);
});

it("reports a viewer tab that does not open", async () => {
  const error = new Error("no window");
  const { logic, reported } = setupFailures(Promise.reject(error));
  await logic.initialize();

  document.querySelector<HTMLElement>(".memex-arxiv-viewer-button")!.click();

  await vi.waitFor(() =>
    expect(reported).toEqual([report(error, "arxiv-open-viewer")]),
  );
  await logic.cleanup();
});
