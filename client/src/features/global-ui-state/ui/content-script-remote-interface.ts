import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import type { ContentScriptGlobalUIState } from "./content-script-logic-types";
import { PageEntity } from "@app/common/features/page-interactions/types";
import { base64ToDataUrl } from "@app/common/features/core/utils/blob-utils";
import { resolveOnboardingSubstepIdForAction } from "@/features/onboarding/utils/types";
import { getImageFileName } from "./content-script-save-helpers";
import type { ContentScriptPartDeps } from "./content-script-parts";

type ContentScriptRemoteInterfaceDeps = Pick<
  ContentScriptPartDeps,
  | "bgModules"
  | "events"
  | "generateContentId"
  | "getInputs"
  | "getSignal"
  | "getState"
  | "plugins"
  | "resolveCurrentContentEntity"
  | "services"
  | "setState"
  | "setUserEntitlementsState"
  | "showSaveNotification"
  | "uploadImage"
  | "waitForPageLoad"
>;

function fetchImageAsBase64Effect(
  services: Pick<ContentScriptPartDeps["services"], "contentExtraction">,
  imageUrl: string,
): Effect.Effect<string, unknown> {
  if (imageUrl.startsWith("data:")) {
    return Effect.succeed(imageUrl);
  }

  return services.contentExtraction
    .fetchImage(imageUrl)
    .pipe(
      Effect.map(({ bytesBase64, mimeType }) =>
        base64ToDataUrl(bytesBase64, mimeType),
      ),
    );
}

/** The upload that the open sidebar shows. A closed sidebar has none. */
type SidebarUpload = {
  tempId: string;
  contentEntityId: string;
  createdAt: number;
  isShown: boolean;
};

function showSidebarUpload(
  deps: ContentScriptRemoteInterfaceDeps,
  upload: SidebarUpload,
  image: { imageUrl: string; previewUrl: string; imageBase64: string },
): void {
  if (upload.isShown) return;
  upload.isShown = true;
  deps.events.emitDetached({
    type: "dashboardImageUploadStarted",
    tempId: upload.tempId,
    contentEntityId: upload.contentEntityId,
    previewUrl: image.previewUrl,
    fileName: getImageFileName(image),
    createdAt: upload.createdAt,
    progress: 0,
  });
}

function reportHighlightFailure(
  deps: ContentScriptRemoteInterfaceDeps,
  error: unknown,
): void {
  if (deps.getSignal().aborted) return;
  deps.bgModules.errorHandling.events.emitDetached({
    type: "captureError",
    error,
    options: {
      context: "annotations:render-highlights",
      errorClass: "yellow",
    },
  });
  deps.events.emitDetached({
    type: "showError",
    errorCategory: "yellow",
    message: "Failed to display highlights.",
  });
}

function showImageSaveStart(deps: ContentScriptRemoteInterfaceDeps): void {
  const onboardingSubstepId = resolveOnboardingSubstepIdForAction({
    action: "save-image",
    url:
      deps.services.globalUIBrowser.getCurrentPageSourceUrlOverride() ??
      window.location.href,
  });
  if (onboardingSubstepId) {
    deps.events.emitDetached({
      type: "onboarding_completeSubsteps",
      substepIds: [onboardingSubstepId],
    });
  }
  if (deps.getState().isSidebarOpen === true) {
    deps.events.emitDetached({
      type: "sidebarOpen",
      tab: "search",
      queryMode: "search",
    });
  } else {
    deps.showSaveNotification({ type: "image", status: "saving" });
  }
}

function showImageSaveSuccess(
  deps: ContentScriptRemoteInterfaceDeps,
  upload: SidebarUpload | null,
): void {
  if (upload) {
    deps.events.emitDetached({
      type: "dashboardImageUploadCompleted",
      tempId: upload.tempId,
    });
  } else {
    deps.showSaveNotification({ type: "image", status: "success" });
  }
}

function showImageSaveFailure(
  deps: ContentScriptRemoteInterfaceDeps,
  failure: { error: unknown; upload: SidebarUpload | null; imageUrl: string },
): void {
  const { error, upload, imageUrl } = failure;
  const errorMessage = error instanceof Error ? error.message : String(error);
  if (upload) {
    showSidebarUpload(deps, upload, {
      imageUrl,
      previewUrl: imageUrl,
      imageBase64: "",
    });
    deps.events.emitDetached({
      type: "dashboardImageUploadFailed",
      tempId: upload.tempId,
      errorMessage,
    });
  } else {
    deps.showSaveNotification({ type: "image", status: "error" });
  }
  deps.events.emitDetached({
    type: "showError",
    errorCategory: "red",
    message: `Error saving image: ${errorMessage}`,
  });
}

function reportImageReadFailure(
  deps: ContentScriptRemoteInterfaceDeps,
  error: unknown,
): void {
  deps.bgModules.errorHandling.events.emitDetached({
    type: "captureError",
    error,
    options: { context: "cs-save-image-failed", errorClass: "red" },
  });
}

/** The image save of the user and its result finish also after a stop. */
function saveImageEffect(
  deps: ContentScriptRemoteInterfaceDeps,
  imageUrl: string,
): Effect.Effect<void> {
  let upload: SidebarUpload | null = null;
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const isSidebarOpen = deps.getState().isSidebarOpen === true;
      showImageSaveStart(deps);
      const { imageId, base64String } = yield* Effect.gen(function* () {
        const id = yield* Effect.tryPromise({
          try: () => deps.generateContentId("image"),
          catch: (error) => error,
        });
        if (isSidebarOpen) {
          upload = {
            tempId: `pending-image-upload:${id}`,
            contentEntityId: id,
            createdAt: Date.now(),
            isShown: false,
          };
        }
        return {
          imageId: id,
          base64String: yield* fetchImageAsBase64Effect(
            deps.services,
            imageUrl,
          ),
        };
      }).pipe(
        // The upload reports its own failure to the error system.
        Effect.tapError((error) =>
          Effect.sync(() => reportImageReadFailure(deps, error)),
        ),
      );
      const image = { imageUrl, imageBase64: base64String };
      if (upload) {
        showSidebarUpload(deps, upload, { ...image, previewUrl: base64String });
      }
      yield* Effect.tryPromise({
        try: () =>
          deps.uploadImage({
            imageId,
            base64String,
            description: getImageFileName(image),
            originalUrl: imageUrl,
            sourceUrl:
              deps.services.globalUIBrowser.getCurrentPageSourceUrlOverride() ??
              window.location.href,
            sourceTitle: document.title,
            progressEventId: upload?.tempId,
          }),
        catch: (error) => error,
      });
      showImageSaveSuccess(deps, upload);
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() =>
          showImageSaveFailure(deps, { error, upload, imageUrl }),
        ),
      ),
    ),
  );
}

/** The remote interface that the content script serves to the background. */
export function createContentScriptRemoteInterface(
  deps: ContentScriptRemoteInterfaceDeps,
): ContentScriptRemoteInterface {
  return {
    events: deps.events,
    auth: {
      setCurrentUserEntitlements: async (entitlements) => {
        deps.setUserEntitlementsState(entitlements);
      },
    },
    lifecycle: {
      unload: async (message) => {
        let nextState: Partial<ContentScriptGlobalUIState> = {};
        if (message.newVersion) {
          nextState.newVersion = message.newVersion;
        }
        deps.setState({ extensionInvalidated: true });
        deps.setState(nextState);
        if (message.canReinject) {
          deps.getInputs().unmountContentScript();
        }
        return { status: "unloaded" };
      },
      checkLoaded: async () => ({ status: "loaded" }),
    },
    contentExtraction: {
      getCurrentPageData: async () => {
        const currentContentEntity = deps.resolveCurrentContentEntity();
        if (currentContentEntity) {
          return currentContentEntity as PageEntity;
        }
        return deps.services.contentExtraction.getPageEntityData();
      },
      extractPageContent: async () =>
        deps.services.contentExtraction.getCurrentPageContent(),
    },
    navigation: {
      handleUrlChanged: async ({ url }) => {
        deps.events.emitDetached({ type: "page_urlChanged", url });
      },
    },
    ui: {
      anchorAndScrollToSelector: ({ contentId }) =>
        runBoundaryEffect(
          Effect.tryPromise({
            try: () =>
              deps.plugins.highlightAnchoring.anchorAndScrollToSelector(
                contentId,
              ),
            catch: (error) => error,
          }).pipe(
            Effect.catch((error) =>
              Effect.sync(() => reportHighlightFailure(deps, error)),
            ),
          ),
        ),
      openSidebar: async ({
        tab,
        forceOpen,
        showPlaceholder,
        threadId,
        messageId,
      }) => {
        const signal = deps.getSignal();
        // The sidebar ignores events until the page's state loaded.
        await deps.waitForPageLoad();
        if (signal.aborted) {
          return;
        }
        deps.events.emitDetached({
          type: "sidebarOpen",
          tab: tab || "search",
          forceOpen,
          showPlaceholder,
          threadId,
          messageId,
        });
      },
      toggleSidebar: async ({
        tab,
        forceOpen,
        showPlaceholder,
        threadId,
        messageId,
      }) => {
        if (deps.getState().isSidebarOpen) {
          deps.events.emitDetached({
            type: "sidebarClose",
          });
          return;
        }

        deps.events.emitDetached({
          type: "sidebarOpen",
          tab: tab || "search",
          forceOpen,
          showPlaceholder,
          threadId,
          messageId,
        });
      },
    },
    notes: {
      getNotesLoadState: async ({ contentId }) => {
        return (
          deps.getState().notesLoadStateByContentEntityId[contentId] ??
          "pristine"
        );
      },
      loadThreadMessageSelectors: async ({ threadId }) => {
        return;
      },
    },
    contextMenu: {
      addHighlight: async () => {
        deps.events.emitDetached({ type: "contextMenuAddHighlight" });
      },
      addNote: async () => {
        deps.events.emitDetached({ type: "contextMenuAddNote" });
      },
      askAI: async () => {
        deps.events.emitDetached({ type: "contextMenuAskAI" });
      },
      saveImage: ({ imageUrl }) =>
        runBoundaryEffect(saveImageEffect(deps, imageUrl)),
    },
  };
}
