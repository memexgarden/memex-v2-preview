import { referencePopoutEvents } from "../utils/reference-popout-events";
import { useContext, type FC } from "react";
import { Popover, PopoverPopup } from "@/features/core/ui/coss/popover";
import { useOverlay } from "@/features/core/ui/components/overlay";
import { Button } from "@/features/core/ui/coss/button";
import { GlassButton } from "@/features/core/ui/project-registry/overlay-button/glass";
import { cn } from "@/features/core/ui/coss/lib/utils";
import {
  hasTextSelectorMarkdownTable,
  TextSelectorMarkdownQuote,
} from "./text-selector-markdown";
import {
  timestampBadgeStyles,
  pill,
  NESTED_QUOTE_DOCUMENT_CLASS_NAME,
  primary,
} from "./node-class-names";
import { NodeViewWrapper } from "@tiptap/react";
import { extractTextFromTiptapJSON } from "@app/common/features/annotations/types";
import { UniversalResultCard } from "@/features/core/live/ui/ui-capabilities";
import { OpenSearchResultSurfaceContext } from "@/features/search/ui/search-container/types";
import { type SelectorEntity } from "@app/common/features/page-interactions/types";
import {
  ExternalReferenceCountersContext,
  MemexEditorContext,
} from "./contexts";
import {
  resolveReferencePillEntity,
  useMemexContentEntityResolver,
  useMemexEditorRuntime,
  useReferencePillContentEntities,
} from "./reference-pill-entities";
import { createReferenceNavigation } from "./reference-navigation";
import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { TextSelectorPillLogic } from "./text-selector-pill-logic";
import { XIcon } from "@/features/icons/ui";
import { shouldShowTextSelectorReferenceTitle } from "./reference-identity-logic";
import {
  getPdfTextMarkupType,
  stripTrailingEmptyParagraphsFromSelectorContent,
  getTextSelectorHighlightContent,
} from "../utils/text-selector-pill-content";
import { type MentionPillProps } from "./mention-pill-props";
import { AsyncFavicon } from "./async-favicon";

export const TextSelectorPill: FC<
  MentionPillProps & {
    mode: "big" | "small";
  }
> = ({
  node,
  editor,
  deleteNode,
  resolvedData,
  isLoading,
  isError,
  resolvedType,
  mode,
}) => {
  const { highlight, title, favicon, contentId, selectorId, content } = {
    ...node.attrs,
    ...resolvedData,
  };
  const { globalLogic, services, uiCapabilities } = useMemexEditorRuntime();
  const openResultSurface = useContext(OpenSearchResultSurfaceContext);
  const contentEntityResolver = useMemexContentEntityResolver();
  const {
    currentContentEntityId: contextCurrentContentEntityId,
    highlightQuery,
    onReferenceActivate,
    renderNestedContent,
  } = useContext(MemexEditorContext);
  const highlightGlobalState = useLogicState(globalLogic);
  const highlightSettingsState = useLogicState(globalLogic.plugins.settings);
  const currentContentEntityId =
    contextCurrentContentEntityId ??
    (typeof highlightGlobalState.currentContentEntity === "string"
      ? highlightGlobalState.currentContentEntity
      : undefined);
  const externalReferenceCounters = useContext(
    ExternalReferenceCountersContext,
  );
  const referenceCounter = externalReferenceCounters?.[selectorId ?? contentId];
  const contentEntities = useReferencePillContentEntities([
    selectorId ?? contentId,
    currentContentEntityId,
  ]);
  const selectorEntity = resolveReferencePillEntity<SelectorEntity>(
    contentEntities,
    contentEntityResolver,
    selectorId ?? contentId ?? undefined,
  );
  const selector = selectorEntity?.type === "selector" ? selectorEntity : null;
  const selectorType = selector?.selector_type;
  const pdfTextMarkupType = getPdfTextMarkupType(selector);
  const highlightColorValue =
    selector != null
      ? uiCapabilities.editor.resolveSelectorHighlightColorValue({
          selector,
          isLinkedToCurrentUser: () =>
            selector.user_id?.trim() != null &&
            selector.user_id.trim() === highlightGlobalState.user?.id,
          highlightColors: highlightSettingsState.settings?.highlightColors,
          publicUserProfilesById: highlightGlobalState.publicUserProfilesById,
        })
      : undefined;
  const shouldShowReferenceTitle =
    Boolean(title && contentId) &&
    shouldShowTextSelectorReferenceTitle({
      contentEntities,
      currentContentEntityId,
      selectorContentId: selectorId ?? contentId,
      annotationContent: editor.getJSON(),
    });
  const text = content
    ? extractTextFromTiptapJSON({
        content,
      })
    : highlight;
  const nestedSelectorContent = content
    ? stripTrailingEmptyParagraphsFromSelectorContent(content)
    : content;
  const shouldRenderMarkdownTable = hasTextSelectorMarkdownTable(text);
  const { logic: textSelectorLogic } = useLogic({
    LogicClass: TextSelectorPillLogic,
    deps: { referencePopoutEvents, mobileBrowser: services.mobileBrowser },
    inputs: {
      nodeAttrs: node.attrs,
      resolvedData,
      resolvedType,
      selectorId,
      contentId,
      selector,
      selectorType,
      onReferenceActivate,
      navigation: createReferenceNavigation(globalLogic),
      runtimeConfig: services.runtimeConfig,
    },
  });
  const { popout: popoutLogic } = textSelectorLogic.plugins;
  const popoutState = useLogicState(popoutLogic);
  const { showPopout } = popoutState;
  const { setIconElement } = popoutLogic;
  const { iconElement } = popoutState;
  const setShowPopout = (show: boolean) =>
    show ? popoutLogic.openPopout() : popoutLogic.closePopout();
  const closePopout = () => {
    popoutLogic.closePopout();
  };
  const clearScheduledPopoutClose = popoutLogic.clearScheduledClose;
  const referenceOverlay = useOverlay({
    kind: "popover",
    isOpen: showPopout && mode !== "small",
    targetRef: iconElement,
    placement: "top",
    offset: 8,
    onClose: () => setShowPopout(false),
  });
  const mixedReferenceOverlay = useOverlay({
    kind: selectorType === "text_chunk" ? "preview-card" : "popover",
    isOpen: showPopout && mode === "small",
    targetRef: iconElement,
    placement: "top",
    offset: 8,
    onClose: closePopout,
    restoreFocus: selectorType !== "text_chunk",
  });
  if (mode === "small") {
    return (
      <NodeViewWrapper
        className="memex-reference flex h-9 items-center whitespace-normal"
        type="text-selector"
        data-content-id={contentId}
      >
        {
          <div
            ref={setIconElement}
            onMouseEnter={textSelectorLogic.handleSmallMouseEnter}
            onMouseLeave={textSelectorLogic.handleSmallMouseLeave}
            className={cn(
              "group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 memex-reference-pill bg-muted",
              `memex-reference-pill--small-text-selector ${timestampBadgeStyles} py-1 px-3.5 mx-0.5 my-0 relative w-fit ${primary}`,
            )}
          >
            <>
              {
                <Button
                  data-reference-primary-action={true}
                  onClick={textSelectorLogic.handleSmallPrimaryClick}
                  variant={"ghost"}
                  size="icon-xs"
                  aria-label={"Open text reference"}
                />
              }

              {referenceCounter}
            </>
          </div>
        }
        {showPopout && iconElement && (
          <Popover {...mixedReferenceOverlay.rootProps} modal={false}>
            <PopoverPopup
              anchor={iconElement}
              {...mixedReferenceOverlay.positionProps}
              portalProps={mixedReferenceOverlay.portalProps}
              {...mixedReferenceOverlay.popupProps}
              {...mixedReferenceOverlay.focusProps}
              onMouseEnter={clearScheduledPopoutClose}
              onMouseLeave={closePopout}
              padding="none"
              className="w-80 overflow-hidden"
            >
              {
                <div className="w-full min-w-0">
                  <>
                    <UniversalResultCard
                      disableActions
                      frameless
                      contentId={contentId}
                      onClick={(event) =>
                        popoutLogic.openPreviewContent({
                          event,
                          contentId,
                          navigation: createReferenceNavigation(globalLogic),
                          runtimeConfig: services.runtimeConfig,
                          openSearchResult:
                            uiCapabilities.search.openSearchResult,
                          surface: openResultSurface,
                        })
                      }
                    />
                  </>
                </div>
              }
            </PopoverPopup>
          </Popover>
        )}
      </NodeViewWrapper>
    );
  }
  if (isLoading) {
    return (
      <NodeViewWrapper
        className="memex-reference"
        type="text-selector"
        data-content-id={contentId}
      >
        {
          <div
            data-reference-loading={"true"}
            className={cn(
              "group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 memex-reference-pill bg-muted",
              `memex-reference-pill--big-text-selector w-full mt-0 mx-0 mb-1 p-0 box-border flex-col items-start gap-0 relative rounded-s-sm rounded-e-xl bg-accent min-h-16 ${primary}`,
            )}
          />
        }
      </NodeViewWrapper>
    );
  }
  const bigTextSelectorContent = (
    <div
      ref={setIconElement}
      data-reference-loading={undefined}
      className={cn(
        "group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 memex-reference-pill bg-muted",
        `memex-reference-pill--big-text-selector w-full mt-0 mx-0 mb-1 p-0 box-border flex-col items-start gap-0 relative rounded-s-sm rounded-e-xl bg-muted ${primary}`,
      )}
    >
      <>
        {
          <Button
            data-reference-primary-action={true}
            onClick={textSelectorLogic.handleBigPrimaryClick}
            variant={"ghost"}
            size="icon-xs"
            aria-label={"Open text reference"}
          />
        }

        {editor.isEditable && (
          <GlassButton
            onClick={(e) => {
              e.stopPropagation();
              deleteNode();
            }}
            data-reference-floating-action={true}
            className="absolute -top-2 -right-2 z-10 invisible group-hover:visible group-focus-within:visible"
            aria-label={"Remove highlight"}
            size={"icon-xs"}
          >
            <XIcon />
          </GlassButton>
        )}
        {isError ? (
          <span className={cn("text-sm", "memex-reference-title truncate")}>
            <>Reference not found</>
          </span>
        ) : (
          <>
            {
              <div
                className={
                  "memex-reference-pill__text-selection flex items-stretch w-full gap-3"
                }
              >
                <>
                  {
                    <div
                      data-testid="text-selector-highlight-bar"
                      className={"w-1 shrink-0 block rounded-s-sm bg-border"}
                      style={
                        highlightColorValue
                          ? {
                              backgroundColor: highlightColorValue,
                            }
                          : undefined
                      }
                    />
                  }
                  {
                    <div className={"flex flex-1 min-w-0 flex-col py-2 pe-3"}>
                      <>
                        {
                          <div
                            className={cn(
                              "flex min-w-0 flex-1 text-muted-foreground text-base",
                              NESTED_QUOTE_DOCUMENT_CLASS_NAME,
                              pdfTextMarkupType === "strikeout" &&
                                "line-through",
                              (pdfTextMarkupType === "underline" ||
                                pdfTextMarkupType === "squiggly") &&
                                "underline",
                              pdfTextMarkupType === "squiggly" &&
                                "decoration-wavy",
                            )}
                          >
                            <>
                              {shouldRenderMarkdownTable ? (
                                <TextSelectorMarkdownQuote text={text} />
                              ) : content ? (
                                renderNestedContent ? (
                                  renderNestedContent({
                                    content: nestedSelectorContent,
                                    selectorId,
                                    highlightQuery,
                                  })
                                ) : (
                                  text
                                )
                              ) : typeof highlight === "string" &&
                                renderNestedContent ? (
                                renderNestedContent({
                                  content:
                                    getTextSelectorHighlightContent(highlight),
                                  selectorId,
                                  highlightQuery,
                                })
                              ) : typeof highlight === "string" ? (
                                <TextSelectorMarkdownQuote text={highlight} />
                              ) : (
                                highlight
                              )}
                            </>
                          </div>
                        }
                        {shouldShowReferenceTitle && (
                          <div
                            className={
                              "flex items-center gap-0.5 w-full -mt-1.5"
                            }
                          >
                            <>
                              {favicon && <AsyncFavicon url={favicon} />}
                              {
                                <span
                                  className={cn(
                                    "text-sm",
                                    "text-muted-foreground",
                                    "truncate",
                                  )}
                                >
                                  <>{title}</>
                                </span>
                              }
                            </>
                          </div>
                        )}
                      </>
                    </div>
                  }
                </>
              </div>
            }
          </>
        )}
      </>
    </div>
  );
  return (
    <NodeViewWrapper
      className="memex-reference"
      type="text-selector"
      data-content-id={contentId}
    >
      {bigTextSelectorContent}
      {showPopout && iconElement && (
        <Popover {...referenceOverlay.rootProps} modal={false}>
          <PopoverPopup
            anchor={iconElement}
            {...referenceOverlay.positionProps}
            portalProps={referenceOverlay.portalProps}
            {...referenceOverlay.popupProps}
            {...referenceOverlay.focusProps}
            padding="none"
            className="w-80 overflow-hidden"
          >
            {
              <div className="w-full min-w-0">
                <>
                  {
                    <Button
                      data-reference-primary-action={true}
                      onClick={textSelectorLogic.scrollToHighlight}
                      variant={"ghost"}
                      aria-label={"Show reference"}
                    />
                  }

                  <UniversalResultCard
                    disableActions
                    frameless
                    contentId={contentId}
                    onClick={(event) =>
                      popoutLogic.openPreviewContent({
                        event,
                        contentId,
                        navigation: createReferenceNavigation(globalLogic),
                        runtimeConfig: services.runtimeConfig,
                        openSearchResult:
                          uiCapabilities.search.openSearchResult,
                        surface: openResultSurface,
                      })
                    }
                  />
                </>
              </div>
            }
          </PopoverPopup>
        </Popover>
      )}
    </NodeViewWrapper>
  );
};
