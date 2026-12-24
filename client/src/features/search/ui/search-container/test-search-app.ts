import { onTestFinished } from "vitest";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { SearchLogic } from "./logic";
import type { SearchLogicProps } from "./search-logic-types";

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
