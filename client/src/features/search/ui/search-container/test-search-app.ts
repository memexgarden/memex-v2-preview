import { expect, onTestFinished } from "vitest";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { SearchLogic } from "./logic";
import type { SearchLogicProps } from "./search-logic-types";
import { fixtureResults, ids } from "./test-search-logic";

/** A signed-in dashboard search with the real background modules and database. */
export async function setupSearchApp(
  options?: Parameters<typeof setupSharedReadApp>[0],
  inputs?: Partial<SearchLogicProps>,
) {
  const app = await setupSharedReadApp(options);
  const { globalLogic, uiServices, bgModules, capturedErrors } = app;
  const shownErrors: unknown[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "showError") shownErrors.push(event);
  });
  const logic = new SearchLogic({
    services: uiServices,
    bgModules,
    globalLogic,
    initialInputs: {
      globalState: globalLogic.state,
      events: globalLogic.events,
      uiCapabilities: createAppUICapabilities(),
      displayContext: "dashboard",
      ...inputs,
    },
  });
  onTestFinished(async () => {
    await logic.cleanup();
    // The Logic sends its last search telemetry in a later task.
    await new Promise((resolve) => setTimeout(resolve));
  });
  return {
    ...app,
    logic,
    shownErrors,
    reportsOf: (part: string) =>
      capturedErrors.flatMap((event) =>
        event.type === "captureError" && event.options?.context?.includes(part)
          ? [event.options.context]
          : [],
      ),
  };
}

/** A search page that shows the fixture results and can confirm a dialog. */
export async function startWithResults(
  inputs?: Partial<SearchLogicProps>,
  options?: Parameters<typeof setupSharedReadApp>[0],
) {
  const app = await setupSearchApp(options, inputs);
  const meta = { returnedCount: fixtureResults.length, hasMore: false };
  await app.logic.initialize();
  app.cloud.setMockResponse("stream-search", [
    { type: "results", results: fixtureResults, meta },
    { type: "complete", meta },
  ]);
  app.logic.setSearchMode("hybrid");
  app.logic.setQuery("why we forget what we read");
  await app.logic.submitQuery();
  await expect.poll(() => app.logic.state.loadState).toBe("success");
  app.globalLogic.addContentEntitiesToCache(fixtureResults);
  app.logic.plugins.confirmation.mountDialog();
  return {
    ...app,
    shownIds: () => app.logic.state.filteredResults.map(({ id }) => id),
    cachedIds: () =>
      ids.filter((id) => app.globalLogic.state.contentEntities[id]),
  };
}
