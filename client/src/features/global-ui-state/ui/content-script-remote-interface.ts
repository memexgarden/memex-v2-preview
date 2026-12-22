import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import type { ContentScriptGlobalUIState } from "./content-script-logic-types";
import { PageEntity } from "@app/common/features/page-interactions/types";
import { base64ToDataUrl } from "@app/common/features/core/utils/blob-utils";
import { resolveOnboardingSubstepIdForAction } from "@/features/onboarding/utils/types";
import { getImageFileName } from "./content-script-save-helpers";
import type { ContentScriptPartDeps } from "./content-script-parts";

type ContentScriptRemoteInterfaceDeps = Pick<
  ContentScriptPartDeps,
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

async function fetchImageAsBase64(
  services: Pick<ContentScriptPartDeps["services"], "contentExtraction">,
  imageUrl: string,
): Promise<string> {
  if (imageUrl.startsWith("data:")) {
    return imageUrl;
  }

  const { bytesBase64, mimeType } =
    await services.contentExtraction.fetchImage(imageUrl);

  return base64ToDataUrl(bytesBase64, mimeType);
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
      anchorAndScrollToSelector: async ({ contentId }) => {
        await deps.plugins.highlightAnchoring
          .anchorAndScrollToSelector(contentId)
          .catch(() => {});
      },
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
      saveImage: async ({ imageUrl }) => {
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
        const shouldUseSidebarInsertFlow =
          deps.getState().isSidebarOpen === true;

        if (shouldUseSidebarInsertFlow) {
          deps.events.emitDetached({
            type: "sidebarOpen",
            tab: "search",
            queryMode: "search",
          });
        } else {
          deps.showSaveNotification({
            type: "image",
            status: "saving",
          });
        }

        let pendingUploadTempId: string | null = null;
        let pendingUploadImageId: string | null = null;
        let pendingUploadCreatedAt: number | null = null;
        let hasEmittedPendingSidebarUpload = false;
        try {
          const imageId = await deps.generateContentId("image");
          pendingUploadImageId = imageId;
          pendingUploadCreatedAt = Date.now();

          if (shouldUseSidebarInsertFlow) {
            pendingUploadTempId = `pending-image-upload:${imageId}`;
          }

          const base64String = await fetchImageAsBase64(
            deps.services,
            imageUrl,
          );
          const fileName = getImageFileName({
            imageUrl,
            imageBase64: base64String,
          });
          const createdAt = pendingUploadCreatedAt;

          if (shouldUseSidebarInsertFlow && pendingUploadTempId != null) {
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: the image upload runs to the end after cleanup, so its progress is still reported.
            deps.events.emitDetached({
              type: "dashboardImageUploadStarted",
              tempId: pendingUploadTempId,
              contentEntityId: imageId,
              previewUrl: base64String,
              fileName,
              createdAt: createdAt ?? Date.now(),
              progress: 0,
            });
            hasEmittedPendingSidebarUpload = true;
          }

          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user saves this image, so the upload must finish after cleanup.
          await deps.uploadImage({
            imageId,
            base64String,
            description: fileName,
            originalUrl: imageUrl,
            sourceUrl:
              // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user saves this image, so the upload must finish after cleanup.
              deps.services.globalUIBrowser.getCurrentPageSourceUrlOverride() ??
              window.location.href,
            sourceTitle: document.title,
            progressEventId: pendingUploadTempId ?? undefined,
          });

          if (!shouldUseSidebarInsertFlow) {
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: the image upload runs to the end after cleanup, so its result ends the "saving" notification.
            deps.showSaveNotification({
              type: "image",
              status: "success",
            });
          } else if (pendingUploadTempId != null) {
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: the image upload runs to the end after cleanup, so its progress is still reported.
            deps.events.emitDetached({
              type: "dashboardImageUploadCompleted",
              tempId: pendingUploadTempId,
            });
          }
        } catch (error) {
          const errorMessage =
            error instanceof Error ? error.message : String(error);
          if (shouldUseSidebarInsertFlow && pendingUploadTempId != null) {
            if (
              !hasEmittedPendingSidebarUpload &&
              pendingUploadImageId != null &&
              pendingUploadCreatedAt != null
            ) {
              // oxlint-disable-next-line architecture/logic-signal -- Rule W: the image upload runs to the end after cleanup, so its failure is still reported.
              deps.events.emitDetached({
                type: "dashboardImageUploadStarted",
                tempId: pendingUploadTempId,
                contentEntityId: pendingUploadImageId,
                previewUrl: imageUrl,
                fileName: getImageFileName({
                  imageUrl,
                  imageBase64: "",
                }),
                createdAt: pendingUploadCreatedAt,
                progress: 0,
              });
              hasEmittedPendingSidebarUpload = true;
            }
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: the image upload runs to the end after cleanup, so its failure is still reported.
            deps.events.emitDetached({
              type: "dashboardImageUploadFailed",
              tempId: pendingUploadTempId,
              errorMessage,
            });
          } else {
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: the image upload runs to the end after cleanup, so its failure is still reported.
            deps.showSaveNotification({
              type: "image",
              status: "error",
            });
          }
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the image upload runs to the end after cleanup, so its failure is still reported.
          deps.events.emitDetached({
            type: "showError",
            errorCategory: "red",
            message: `Error saving image: ${errorMessage}`,
          });
          return;
        }
      },
    },
  };
}
