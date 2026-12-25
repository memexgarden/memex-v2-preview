import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import type { RegisteredModule } from "@/features/web-extension-rpc/types";

type UiModule = "contentExtraction" | "contextMenu" | "notes" | "ui";

/** The standby answers these calls itself. */
export type StandbyAnswers = Omit<
  ContentScriptRemoteInterface,
  "events" | UiModule
>;

/** The calls of the background that only the in-page UI can answer. */
const UI_CALLS: {
  [Module in UiModule]: Record<
    keyof ContentScriptRemoteInterface[Module],
    true
  >;
} = {
  contentExtraction: { getCurrentPageData: true, extractPageContent: true },
  contextMenu: {
    addHighlight: true,
    addNote: true,
    askAI: true,
    saveImage: true,
  },
  notes: { getNotesLoadState: true, loadThreadMessageSelectors: true },
  ui: {
    anchorAndScrollToSelector: true,
    openSidebar: true,
    toggleSidebar: true,
  },
};

/**
 * The modules that the content script serves to the background, during
 * standby. `callUi` loads the in-page UI and gives it the call.
 */
export function createStandbyModules(
  answers: StandbyAnswers,
  callUi: (
    moduleName: string,
    methodName: string,
    args: unknown[],
  ) => Promise<unknown>,
): Record<string, RegisteredModule> {
  const uiModules = Object.entries(UI_CALLS).map(([moduleName, methods]) => [
    moduleName,
    Object.fromEntries(
      Object.keys(methods).map((methodName) => [
        methodName,
        (...args: unknown[]) => callUi(moduleName, methodName, args),
      ]),
    ),
  ]);
  return { ...answers, ...Object.fromEntries(uiModules) };
}
