// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://arxiv.org/abs/2401.00001"}
import { afterEach, expect, it, vi } from "vitest";
import { createPageStateAccountReader } from "@/features/core/utils/save-account";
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
    readSaveAccount: createPageStateAccountReader(() => ({ id: "user-1" })),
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
    [
      {
        data: { url: "https://arxiv.org/pdf/2401.00001" },
        expectedUserId: "user-1",
      },
    ],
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
