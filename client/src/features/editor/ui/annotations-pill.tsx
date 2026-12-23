import { referencePopoutEvents } from "../utils/reference-popout-events";
import { useContext, type FC } from "react";
import { Popover, PopoverPopup } from "@/features/core/ui/coss/popover";
import { useOverlay } from "@/features/core/ui/components/overlay";
import { Button } from "@/features/core/ui/coss/button";
import { Badge } from "@/features/core/ui/coss/badge";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { timestampBadgeStyles, pill, primary } from "./node-class-names";
import { NodeViewWrapper } from "@tiptap/react";
import { UniversalResultCard } from "@/features/core/live/ui/ui-capabilities";
import { OpenSearchResultSurfaceContext } from "@/features/search/ui/search-container/types";
import {
  ExternalReferenceCountersContext,
  MemexEditorContext,
} from "./contexts";
import {
  useMemexContentEntityResolver,
  useMemexEditorRuntime,
} from "./reference-pill-entities";
import { createReferenceNavigation } from "./reference-navigation";
import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { ReferenceHoverLogic } from "./reference-hover-logic";
import { ReferencePopoutLogic } from "./reference-popout-logic";
import { XIcon } from "@/features/icons/ui";
import { type MentionPillProps } from "./mention-pill-props";
import { AsyncFavicon } from "./async-favicon";

export const AnnotationsPill: FC<
  MentionPillProps & {
    mode: "big" | "small";
  }
> = ({ node, editor, deleteNode, resolvedData, isLoading, isError, mode }) => {
  const { highlight, title, favicon, contentId, selectorId, content, url } = {
    ...resolvedData,
    ...node.attrs,
  };
  const { globalLogic, services, uiCapabilities } = useMemexEditorRuntime();
  const { logic } = useLogic({
    LogicClass: ReferencePopoutLogic,
    deps: { referencePopoutEvents, mobileBrowser: services.mobileBrowser },
  });
  const { popout: popoutLogic } = logic.plugins;
  const popoutState = useLogicState(popoutLogic);
  const { logic: hoverLogic, state: hoverState } = useLogic({
    LogicClass: ReferenceHoverLogic,
    deps: {},
  });
  const { showPopout } = popoutState;
  const { hovered } = hoverState;
  const { setIconElement } = popoutLogic;
  const { iconElement } = popoutState;
  const isEditable = editor.isEditable;
  const setShowPopout = (show: boolean) =>
    show ? popoutLogic.openPopout() : popoutLogic.closePopout();
  const openResultSurface = useContext(OpenSearchResultSurfaceContext);
  const contentEntityResolver = useMemexContentEntityResolver();
  const { renderNestedContent } = useContext(MemexEditorContext);
  const externalReferenceCounters = useContext(
    ExternalReferenceCountersContext,
  );
  const referenceCounter = externalReferenceCounters?.[contentId];
  const annotationScrollTarget = {
    contentEntityResolver,
    annotationContent: content,
    selectorId,
    contentId,
    navigation: createReferenceNavigation(globalLogic),
    runtimeConfig: services.runtimeConfig,
  };
  const referenceOverlay = useOverlay({
    kind: "popover",
    isOpen: showPopout,
    targetRef: iconElement,
    placement: "top",
    offset: 8,
    onClose: () => setShowPopout(false),
  });
  if (mode === "small") {
    return (
      <NodeViewWrapper
        className="memex-reference"
        type="annotation"
        data-content-id={contentId}
      >
        {
          <div
            ref={setIconElement}
            className={cn(
              "group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 memex-reference-pill bg-muted",
              `memex-reference-pill--small-content ${timestampBadgeStyles} w-fit mx-0.5 my-0 border-0 cursor-pointer ${primary}`,
            )}
          >
            <>
              {
                <Button
                  data-reference-primary-action={true}
                  onClick={(event) =>
                    popoutLogic.openAnnotationReference(
                      event,
                      annotationScrollTarget,
                    )
                  }
                  variant={"ghost"}
                  size="icon-xs"
                  aria-label={"Open content reference"}
                />
              }

              {referenceCounter != null ? (
                <Badge size="sm">
                  <>{referenceCounter}</>
                </Badge>
              ) : (
                <AsyncFavicon url={url} />
              )}
            </>
          </div>
        }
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
        type="annotation"
        data-content-id={contentId}
      >
        {
          <div
            data-reference-loading={"true"}
            className={cn(
              "group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 memex-reference-pill bg-muted",
              `w-full p-3 gap-2 flex-row items-center relative whitespace-nowrap overflow-hidden text-ellipsis bg-background min-h-14 ${primary}`,
            )}
          />
        }
      </NodeViewWrapper>
    );
  }
  return (
    <NodeViewWrapper
      className="memex-reference"
      type="annotation"
      data-content-id={contentId}
    >
      {
        <div
          ref={setIconElement}
          onMouseEnter={() => hoverLogic.setHovered(true)}
          onMouseLeave={() => hoverLogic.setHovered(false)}
          data-reference-loading={undefined}
          className={cn(
            "group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 memex-reference-pill bg-muted",
            `w-full p-3 gap-2 flex-row items-center relative whitespace-nowrap overflow-hidden text-ellipsis bg-background ${primary}`,
          )}
        >
          <>
            {
              <Button
                data-reference-primary-action={true}
                onClick={(event) =>
                  popoutLogic.openAnnotationReference(
                    event,
                    annotationScrollTarget,
                  )
                }
                variant={"ghost"}
                size="icon-xs"
                aria-label={"Open annotation reference"}
              />
            }

            {
              <div
                className={`memex-reference-icon flex items-center justify-center size-5 ${primary}`}
              >
                <>
                  {
                    <Button
                      data-reference-primary-action={true}
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteNode();
                      }}
                      variant={"ghost"}
                      size="icon-xs"
                      aria-label={"Remove reference"}
                    />
                  }

                  {hovered && isEditable && (
                    <XIcon size="14px" className="shrink-0" />
                  )}
                  <div
                    className={
                      hovered && isEditable
                        ? "hidden"
                        : "flex items-center justify-center"
                    }
                    style={{
                      display: hovered && isEditable ? "none" : "flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <AsyncFavicon url={url} />
                  </div>
                </>
              </div>
            }
            {isError ? (
              <span className={cn("text-sm", "memex-reference-title truncate")}>
                <>Reference not found</>
              </span>
            ) : (
              <div className={"flex flex-col gap-2 min-w-0 flex-1"}>
                <>
                  {resolvedData.content ? (
                    renderNestedContent ? (
                      renderNestedContent({
                        content: resolvedData.content,
                        selectorId,
                      })
                    ) : (
                      highlight
                    )
                  ) : (
                    <div className={cn("text-sm", "line-clamp-2")}>
                      <>{highlight}</>
                    </div>
                  )}
                </>
              </div>
            )}
          </>
        </div>
      }
      {showPopout && content && iconElement && (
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
                      onClick={() =>
                        popoutLogic.scrollToAnnotationTarget(
                          annotationScrollTarget,
                        )
                      }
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
