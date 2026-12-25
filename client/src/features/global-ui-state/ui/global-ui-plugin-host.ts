import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { ExtGlobalUIState } from "../types";
import type { BaseGlobalUILogic } from "./base-global-ui-logic";
import type { ExtUIDependencies, ExtUIPlugins } from "./global-ui-logic-types";
import type { GlobalUIHostUpdatesController } from "./global-ui-host-updates-controller";

type HostLogic = BaseGlobalUILogic<ExtUIDependencies, ExtGlobalUIState>;

/** What the global plugins read from and call on BaseGlobalUILogic. */
export type GlobalUIPluginHost = {
  getState(): ExtGlobalUIState;
  setSharedState(updates: Partial<ExtGlobalUIState>): void;
  events: {
    emitDetached(event: ExtUIEvent): void;
    listen(listener: (event: ExtUIEvent) => void): () => void;
  };
  plugins: ExtUIPlugins;
  runWithTabBlocking: HostLogic["runWithTabBlocking"];
  loadLibraryResourcesIntoGlobalCache: HostLogic["loadLibraryResourcesIntoGlobalCache"];
  isActionAllowed: HostLogic["isActionAllowed"];
  checkExtensionValidity: HostLogic["checkExtensionValidity"];
  deleteAnnotation: HostLogic["deleteAnnotation"];
  hasReaderDocument(): boolean;
  getExternalCurrentPage: HostLogic["getExternalCurrentPage"];
  applyTrackedOnboardingPath: GlobalUIHostUpdatesController["applyTrackedOnboardingPath"];
  getHighlightUserBubbleContext: HostLogic["getHighlightUserBubbleContext"];
  isPageReadyForStorageOps(): boolean;
};

export type GlobalUIPluginFactoryParams = {
  deps: ExtUIDependencies;
  getHost: () => GlobalUIPluginHost;
};

export type GlobalUIPluginFactories = {
  settings: () => ExtUIPlugins["settings"];
  tags: () => ExtUIPlugins["tags"];
  views: () => ExtUIPlugins["views"];
  autoTagging: () => ExtUIPlugins["autoTagging"];
  highlightAnchoring: () => ExtUIPlugins["highlightAnchoring"];
  onboarding: () => ExtUIPlugins["onboarding"];
  highlightSaves: () => ExtUIPlugins["highlightSaves"];
};

/** Makes the factories of the global plugins; the composition supplies it. */
export type CreateGlobalUIPluginFactories = (
  params: GlobalUIPluginFactoryParams,
) => GlobalUIPluginFactories;
