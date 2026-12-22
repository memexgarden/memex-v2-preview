import { SettingsGlobalLogicPlugin } from "@/features/settings/logic-plugin";
import { TagsGlobalLogicPlugin } from "@/features/tag-picker/logic-plugin";
import { ViewsGlobalLogicPlugin } from "@/features/views/logic-plugin";
import { AutoTaggingGlobalLogicPlugin } from "@/features/auto-tagging/logic-plugin";
import { getContentIdForUrl } from "@app/common/features/page-interactions/utils";
import { HighlightAnchoringGlobalLogicPlugin } from "@/features/annotations/global-logic-plugin";
import { OnboardingGlobalLogicPlugin } from "@/features/onboarding/logic-plugin";
import { resolveOnboardingSubstepIdForAction } from "@/features/onboarding/logic-plugin/registry";
import type { ExtUIEvent } from "@/ui-scripts/types";
import type { ExtGlobalUIState } from "../types";
import type { BaseGlobalUILogic } from "./base-logic";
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
  getExternalCurrentPage: HostLogic["getExternalCurrentPage"];
  applyTrackedOnboardingPath: GlobalUIHostUpdatesController["applyTrackedOnboardingPath"];
  getHighlightUserBubbleContext: HostLogic["getHighlightUserBubbleContext"];
  isPageReadyForStorageOps(): boolean;
};

/**
 * The factories of the global plugins of BaseGlobalUILogic. The Logic gives
 * them to its constructor, so the plugins keep their lifecycle. A plugin reads
 * the Logic through `getHost` only after the Logic is constructed.
 */
export function createGlobalUIPluginFactories(params: {
  deps: ExtUIDependencies;
  getHost: () => GlobalUIPluginHost;
}) {
  const { deps, getHost } = params;
  const annotationService = deps.services.annotations;
  return {
    settings: () =>
      new SettingsGlobalLogicPlugin({
        logger: deps.services.logger,
        getUser: () => getHost().getState().user,
        updateUserSettings: (settings) => {
          if (!getHost().getState().user) {
            return;
          }
          getHost().setSharedState({
            user: { ...getHost().getState().user, settings },
          } as Partial<ExtGlobalUIState>);
        },
        auth: deps.bgModules.auth,
        errorHandling: deps.bgModules.errorHandling,
        settings: deps.bgModules.settings,
        aiExecutions: deps.bgModules.aiExecutions,
        keyboardShortcuts: deps.services.keyboardShortcuts,
        browserLocation: deps.services.browserLocation,
        events: {
          emitDetached: (event) => getHost().events.emitDetached(event),
        },
        isPageReadyForStorageOps: () => {
          return getHost().isPageReadyForStorageOps();
        },
      }),
    tags: () =>
      new TagsGlobalLogicPlugin({
        logger: deps.services.logger,
        getContentIdForUrl,
        resolveTagOnboardingSubstep: (url) =>
          resolveOnboardingSubstepIdForAction({
            action: "tag-page",
            url,
          }),
        getGlobalState: () => ({
          currentContentEntity: getHost().getState().currentContentEntity,
          contentEntities: getHost().getState().contentEntities,
        }),
        setContentEntities: (contentEntities) => {
          getHost().setSharedState({
            contentEntities,
          } as Partial<ExtGlobalUIState>);
        },
        withTabBlocking: (process) => getHost().runWithTabBlocking(process),
        loadLibraryResourcesIntoGlobalCache: (options) =>
          getHost().loadLibraryResourcesIntoGlobalCache(options),
        isActionAllowed: (options) => getHost().isActionAllowed(options),
        isExtensionContextInvalid: () => getHost().checkExtensionValidity(),
        pageInteractions: deps.bgModules.pageInteractions,
        folders: deps.bgModules.tagPicker,
        browserLocation: deps.services.browserLocation,
        captureError: (error, context, errorClass = "yellow") => {
          deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: { context, errorClass },
          });
        },
        events: {
          emitDetached: (event) => getHost().events.emitDetached(event),
        },
      }),
    views: () =>
      new ViewsGlobalLogicPlugin({
        getTagsState: () => getHost().plugins.tags.state,
        cacheTagEntities: (tagEntities) =>
          getHost().plugins.tags.cacheTagEntities(tagEntities),
        loadLibraryResourcesIntoGlobalCache: (options) =>
          getHost().loadLibraryResourcesIntoGlobalCache(options),
        events: {
          emitDetached: (event) => getHost().events.emitDetached(event),
        },
      }),
    autoTagging: () =>
      new AutoTaggingGlobalLogicPlugin({
        pageInteractions: deps.bgModules.pageInteractions,
      }),
    highlightAnchoring: () =>
      new HighlightAnchoringGlobalLogicPlugin({
        services: { logger: deps.services.logger },
        getGlobalState: () => ({
          currentContentEntity: getHost().getState().currentContentEntity,
          contentEntities: getHost().getState().contentEntities,
          referencesByContentEntityId:
            getHost().getState().referencesByContentEntityId,
          publicUserProfilesById: getHost().getState().publicUserProfilesById,
          user: getHost().getState().user,
          settings: getHost().plugins.settings.state,
        }),
        annotations: {
          renderHighlights: (selectors) =>
            annotationService.renderHighlights(
              selectors.map((selector) => ({
                ...selector,
                hoverContext: getHost().getHighlightUserBubbleContext(),
              })),
            ),
          renderOneHighlight: (...args) =>
            annotationService.renderOneHighlight(...args),
          renderHighlightRange: (...args) =>
            annotationService.renderHighlightRange(...args),
          styleHighlights: (...args) =>
            annotationService.styleHighlights(...args),
          applyColorToHighlight: (...args) =>
            annotationService.applyColorToHighlight(...args),
          findHighlightsByContentId: (selectorId, searchRoot) =>
            annotationService.findHighlightsByContentId(selectorId, searchRoot),
          removeHighlights: (highlights) =>
            annotationService.removeHighlights(highlights),
          createHighlightSelector: (...args) =>
            annotationService.createHighlightSelector(...args),
          setHighlightFocus: (...args) =>
            annotationService.setHighlightFocus(...args),
          selectHighlight: (...args) =>
            annotationService.selectHighlight(...args),
          scrollToHighlights: (highlights) =>
            annotationService.scrollToHighlights(highlights),
          refreshHighlightColor: (...args) =>
            annotationService.refreshHighlightColor(...args),
        },
        pageInteractions: deps.bgModules.pageInteractions,
        webExtension: deps.services.webExtension,
        errorHandling: deps.bgModules.errorHandling,
        runtimeConfig: deps.services.runtimeConfig,
        buildFlags: deps.services.buildFlags,
        browser: deps.services.annotationBrowser,
        events: {
          listen: (listener) => getHost().events.listen(listener as never),
          emitDetached: (event) => getHost().events.emitDetached(event),
        },
        updateContentEntity: (entity) => {
          getHost().setSharedState({
            contentEntities: {
              ...getHost().getState().contentEntities,
              [entity.id]: entity,
            },
          } as Partial<ExtGlobalUIState>);
        },
        deleteAnnotation: (id) => getHost().deleteAnnotation(id),
        isExtensionContextInvalid: () => getHost().checkExtensionValidity(),
      }),
    onboarding: () =>
      new OnboardingGlobalLogicPlugin({
        logger: deps.services.logger,
        events: {
          listen: (listener) => getHost().events.listen(listener as never),
        },
        onboarding: deps.bgModules.onboarding,
        getCurrentUrl: () =>
          getHost().getExternalCurrentPage()?.url ??
          (deps.services.globalUIBrowser.hasWindow()
            ? deps.services.globalUIBrowser.getCurrentUrl()
            : ""),
        getUserOnboardingPath: () => {
          const user = getHost().getState().user;
          return user ? (user.onboardingPath ?? null) : undefined;
        },
        getCurrentUserId: () => getHost().getState().user?.id,
        applyTrackedOnboardingPath: (onboardingPath) =>
          getHost().applyTrackedOnboardingPath(onboardingPath),
      }),
  };
}
