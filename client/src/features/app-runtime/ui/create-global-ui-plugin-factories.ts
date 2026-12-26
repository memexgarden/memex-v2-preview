import { KeyedSavesPlugin } from "@/features/core/logic/keyed-saves-plugin";
import { SettingsGlobalPlugin } from "@/features/settings/ui/settings-global-plugin";
import { TagsGlobalPlugin } from "@/features/tag-picker/ui/tags-global-plugin";
import { ViewsGlobalPlugin } from "@/features/views/ui/views-global-plugin";
import { AutoTaggingGlobalPlugin as AutoTaggingGlobalLogicPlugin } from "@/features/auto-tagging/ui/auto-tagging-global-plugin";
import { getContentIdForUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import { HighlightAnchoringGlobalPlugin } from "@/features/annotations/ui/highlight-anchoring-global-plugin";
import { OnboardingGlobalPlugin } from "@/features/onboarding/ui/onboarding-global-plugin";
import { resolveOnboardingSubstepIdForAction } from "@/features/onboarding/utils/types";
import type { ExtGlobalUIState } from "@/features/global-ui-state/types";
import type {
  GlobalUIPluginFactories,
  GlobalUIPluginFactoryParams,
} from "@/features/global-ui-state/ui/global-ui-plugin-host";

/**
 * The factories of the global plugins of BaseGlobalUILogic. The composition
 * gives this function to the Logic, and the Logic calls it in its constructor,
 * so the plugins keep their lifecycle. A plugin reads the Logic through
 * `getHost` only after the Logic is constructed.
 */
export function createGlobalUIPluginFactories(
  params: GlobalUIPluginFactoryParams,
): GlobalUIPluginFactories {
  const { deps, getHost } = params;
  const annotationService = deps.services.annotations;
  return {
    settings: () =>
      new SettingsGlobalPlugin({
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
        pageHelperMode: deps.pageHelperMode,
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
      new TagsGlobalPlugin({
        logger: deps.services.logger,
        getContentIdForUrl,
        resolveTagOnboardingSubstep: (url) =>
          resolveOnboardingSubstepIdForAction({
            action: "tag-page",
            url,
          }),
        getGlobalState: () => ({
          user: getHost().getState().user,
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
      new ViewsGlobalPlugin({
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
        getUserId: () => getHost().getState().user?.id,
      }),
    highlightAnchoring: () =>
      new HighlightAnchoringGlobalPlugin({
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
        writeApp: {
          get state() {
            return getHost().getState();
          },
          get plugins() {
            return getHost().plugins;
          },
        },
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
        isExtensionContextInvalid: () => getHost().checkExtensionValidity(),
        hasReaderDocument: () => getHost().hasReaderDocument(),
      }),
    highlightSaves: () => new KeyedSavesPlugin({ services: deps.services }),
    onboarding: () => {
      const saves = new KeyedSavesPlugin({ services: deps.services });
      return new OnboardingGlobalPlugin({
        saveProgress: (key, work) => saves.save(key, work),
        captureError: (error, context) => {
          deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: { context, errorClass: "yellow" },
          });
        },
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
      });
    },
  };
}
