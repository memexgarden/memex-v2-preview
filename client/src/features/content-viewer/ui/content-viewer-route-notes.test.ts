import { expect, it } from "vitest";
import { setupLogicTest } from "@/features/core/tests/full-application";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { ContentViewerPageLogic } from "./content-viewer-page-logic";
import { createTestContentViewerInputs } from "./test-content-viewer-page";

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The page of a video, which holds the request for the notes of its document. */
async function openVideoPage() {
  const { globalLogic, holdNext } = await setupSharedReadApp();
  const notes = holdNext("get_current_user_page_annotations_grouped");
  const emitted: string[] = [];
  globalLogic.events.listen(({ type }) => void emitted.push(type));
  const page = createTestContentViewerInputs({
    // The seeded video of landing-demo-diverse-library.sql.
    url: "https://www.youtube.com/watch?v=K_i1TUp0xrM",
    // An automatic save reads the notes again, so leave it out.
    shouldDeferViewerAutoSaveToTranscriptReader: true,
  });
  // A video needs no stored file.
  Object.assign(page.initialInputs.context, {
    storage: {},
    globalLogic,
    events: globalLogic.events,
  });
  const { logic } = await setupLogicTest(
    {},
    () => new ContentViewerPageLogic({ initialInputs: page.initialInputs }),
  );
  await notes.reached;
  return {
    logic,
    notes,
    /** Waits until the global Logic has the notes. */
    notesLoaded: () =>
      expect
        .poll(() =>
          Object.values(globalLogic.state.notesLoadStateByContentEntityId),
        )
        .toEqual(["success"]),
    reports: () => page.reports.map(({ options }) => options.context),
    eventsOfType: (type: string) => emitted.filter((event) => event === type),
  };
}

it("reports a failed load of the notes and shows one message", async () => {
  const page = await openVideoPage();

  page.notes.fail(new Error("Offline"));

  await expect.poll(page.reports).toEqual(["content-viewer:load-notes"]);
  await settle();
  expect(page.eventsOfType("showError")).toHaveLength(1);
}, 30_000);

it("ignores notes that arrive after the page closes", async () => {
  const page = await openVideoPage();

  await page.logic.cleanup();
  page.notes.release();
  await page.notesLoaded();
  await settle();

  expect(page.eventsOfType("rerenderHighlights")).toEqual([]);
}, 30_000);
