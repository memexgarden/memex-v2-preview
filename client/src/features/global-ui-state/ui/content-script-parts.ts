import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import type { ContentScriptGlobalUILogic } from "./content-script-global-ui-logic";
import type {
  ContentScriptGlobalUIState,
  Dependencies,
  Props,
} from "./content-script-logic-types";
import { ContentScriptPageInfoController } from "./content-script-page-info-controller";
import { ContentScriptPageLoadController } from "./content-script-page-load-controller";
import { ContentScriptPageSaveController } from "./content-script-page-save-controller";
import { createContentScriptRemoteInterface } from "./content-script-remote-interface";

/** Gives the parts the exact signature of each Logic member they call. */
type HostLogic = ContentScriptGlobalUILogic;

/**
 * What ContentScriptGlobalUILogic gives to the parts that it delegates to.
 * The Logic keeps the one state: a part reads it through the Logic and
 * changes it with `setState`.
 */
export type ContentScriptHost = {
  services: Dependencies["services"];
  bgModules: Dependencies["bgModules"];
  pageHelperMode: Dependencies["pageHelperMode"];
  plugins: HostLogic["plugins"];
  events: HostLogic["events"];
  getState: () => ContentScriptGlobalUIState;
  setState: (updates: Partial<ContentScriptGlobalUIState>) => void;
  getSignal: () => AbortSignal;
  getInputs: () => Props;
  subscribe: HostLogic["subscribe"];
  resolveCurrentContentEntity: HostLogic["resolveCurrentContentEntity"];
  isActionAllowed: HostLogic["isActionAllowed"];
  setPendingSearchEntry: HostLogic["setPendingSearchEntry"];
  removePendingSearchEntry: HostLogic["removePendingSearchEntry"];
  checkExtensionValidity: HostLogic["checkExtensionValidity"];
  runContentEntitySaveProcess: HostLogic["runContentEntitySaveProcess"];
  withTabBlockingEffect: HostLogic["withTabBlockingEffect"];
  refreshEntitlementsOnce: HostLogic["refreshEntitlementsOnce"];
  hasInFlightSourceContentSave: HostLogic["hasInFlightSourceContentSave"];
  loadNotesForContentId: HostLogic["loadNotesForContentId"];
  setUserEntitlementsState: HostLogic["setUserEntitlementsState"];
  showSaveNotification: HostLogic["showSaveNotification"];
  generateContentId: HostLogic["generateContentId"];
  uploadImage: HostLogic["uploadImage"];
};

/** What one part calls on another part. createContentScriptParts links them. */
type ContentScriptLinks = {
  applySavedCurrentPageEntity: ContentScriptPageSaveController["applySavedCurrentPageEntity"];
  getPageKey: ContentScriptPageLoadController["getPageKey"];
  loadPageInfoEffect: ContentScriptPageInfoController["loadPageInfoEffect"];
  updatePageReadyForStorageOps: ContentScriptPageLoadController["updatePageReadyForStorageOps"];
  waitForPageLoad: ContentScriptPageLoadController["waitForPageLoad"];
};

export type ContentScriptPartDeps = ContentScriptHost & ContentScriptLinks;

/** The parts that ContentScriptGlobalUILogic delegates to. */
export type ContentScriptParts = {
  pageSave: ContentScriptPageSaveController;
  pageInfo: ContentScriptPageInfoController;
  pageLoad: ContentScriptPageLoadController;
  remoteInterface: ContentScriptRemoteInterface;
};

/**
 * Creates the parts and links the members that one part calls on another.
 * A link calls the part when it runs, so the order of the parts does not
 * matter.
 */
export function createContentScriptParts(
  host: ContentScriptHost,
): ContentScriptParts {
  const links: ContentScriptLinks = {
    applySavedCurrentPageEntity: (...args) =>
      parts.pageSave.applySavedCurrentPageEntity(...args),
    getPageKey: () => parts.pageLoad.getPageKey(),
    loadPageInfoEffect: (...args) => parts.pageInfo.loadPageInfoEffect(...args),
    updatePageReadyForStorageOps: (...args) =>
      parts.pageLoad.updatePageReadyForStorageOps(...args),
    waitForPageLoad: () => parts.pageLoad.waitForPageLoad(),
  };
  const deps = { ...host, ...links };
  const parts: ContentScriptParts = {
    pageSave: new ContentScriptPageSaveController(deps),
    pageInfo: new ContentScriptPageInfoController(deps),
    pageLoad: new ContentScriptPageLoadController(deps),
    remoteInterface: createContentScriptRemoteInterface(deps),
  };
  return parts;
}
