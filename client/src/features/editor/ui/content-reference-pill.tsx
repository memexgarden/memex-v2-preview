import { referencePopoutEvents } from "../utils/reference-popout-events";
import { useContext, type FC } from "react";
import { Popover, PopoverPopup } from "@/features/core/ui/coss/popover";
import { useOverlay } from "@/features/core/ui/components/overlay";
import { Button } from "@/features/core/ui/coss/button";
import { Badge } from "@/features/core/ui/coss/badge";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { timestampBadgeStyles, pill, primary } from "./node-class-names";
import { NodeViewWrapper } from "@tiptap/react";
import Icon from "@/features/core/ui/components/icon";
import { UniversalResultCard } from "@/features/core/live/ui/ui-capabilities";
import { OpenSearchResultSurfaceContext } from "@/features/search/ui/search-container/types";
import { getFaviconByUrl } from "@/features/core/utils/favicon";
import { ExternalReferenceCountersContext } from "./contexts";
import {
  useMemexEditorRuntime,
  useReferencePillContentEntities,
} from "./reference-pill-entities";
import { createReferenceNavigation } from "./reference-navigation";
import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { ReferenceHoverLogic } from "./reference-hover-logic";
import { ReferencePopoutLogic } from "./reference-popout-logic";
import { MessageSquareIcon, XIcon } from "@/features/icons/ui";
import { getYoutubeSegmentReferenceLabel } from "./youtube-reference-logic";
import { type MentionPillProps } from "./mention-pill-props";
import { AsyncFavicon } from "./async-favicon";

export const ContentReferencePill: FC<
  MentionPillProps & {
    mode: "big" | "small";
  }
> = ({ node, editor, deleteNode, resolvedData, isLoading, isError, mode }) => {
  const { title, favicon, url, text, contentId, type, referenceType } = {
    ...resolvedData,
    ...node.attrs,
  };
  const chatMessageId = node.attrs.chatMessageId as string | null;
  const { events, globalLogic, services, uiCapabilities } =
    useMemexEditorRuntime();
  const { logic } = useLogic({
    LogicClass: ReferencePopoutLogic,
    deps: { referencePopoutEvents, mobileBrowser: services.mobileBrowser },
  });
  const { popout: popoutLogic } = logic.plugins;
  const popoutState = useLogicState(popoutLogic);
  const { showPopout } = popoutState;
  const { logic: hoverLogic, state: hoverState } = useLogic({
    LogicClass: ReferenceHoverLogic,
    deps: {},
  });
  const { hovered } = hoverState;
  const { setIconElement } = popoutLogic;
  const { iconElement } = popoutState;
  const isEditable = editor.isEditable;
  const setShowPopout = (show: boolean) =>
    show ? popoutLogic.openPopout() : popoutLogic.closePopout();
  const openResultSurface = useContext(OpenSearchResultSurfaceContext);
  const isTweet = referenceType === "twitter";
  const isYoutube = referenceType === "youtube";
  const isChatReference =
    referenceType === "chat-thread" || referenceType === "chat-message";
  const isChatMessage = referenceType === "chat-message";
  const externalReferenceCounters = useContext(
    ExternalReferenceCountersContext,
  );
  const referenceCounter = externalReferenceCounters?.[contentId];
  const pillEntities = useReferencePillContentEntities([
    node.attrs.selectorId ?? contentId,
  ]);
  const youtubeSegmentReferenceLabel = getYoutubeSegmentReferenceLabel({
    contentEntities: pillEntities,
    selectorId:
      typeof node.attrs.selectorId === "string" ? node.attrs.selectorId : null,
    contentId: typeof contentId === "string" ? contentId : null,
  });
  const favicon_url = getFaviconByUrl(url, services.runtimeConfig);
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
        type={type}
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
                    popoutLogic.openChatMessageOrTogglePopout(event, {
                      isChatMessage,
                      contentId,
                      chatMessageId,
                      events,
                    })
                  }
                  variant={"ghost"}
                  size="icon-xs"
                  aria-label={"Open content reference"}
                />
              }

              {youtubeSegmentReferenceLabel != null ? (
                <Badge size="sm">
                  <>{youtubeSegmentReferenceLabel}</>
                </Badge>
              ) : referenceCounter != null ? (
                <Badge size="sm">
                  <>{referenceCounter}</>
                </Badge>
              ) : isChatReference ? (
                <MessageSquareIcon size="16px" className="shrink-0" />
              ) : (
                <AsyncFavicon url={favicon} />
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
        type={type}
        data-content-id={contentId}
      >
        {
          <div
            data-reference-loading={"true"}
            className={cn(
              "group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 memex-reference-pill bg-muted",
              `memex-reference-pill--big-content w-full py-0.5 px-3 gap-2 bg-muted min-h-8 ${primary}`,
            )}
          />
        }
      </NodeViewWrapper>
    );
  }
  return (
    <NodeViewWrapper
      className="memex-reference"
      type={type}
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
            `memex-reference-pill--big-content w-full py-0.5 px-3 gap-2 bg-muted ${primary}`,
          )}
        >
          <>
            {
              <Button
                data-reference-primary-action={true}
                onClick={(event) =>
                  popoutLogic.openChatMessageOrTogglePopout(event, {
                    isChatMessage,
                    contentId,
                    chatMessageId,
                    events,
                  })
                }
                variant={"ghost"}
                size="icon-xs"
                aria-label={"Open content reference"}
              />
            }

            {
              <div
                className={`memex-reference-icon flex items-center justify-center size-5 ${primary}`}
              >
                <>
                  {hovered && isEditable && (
                    <Button
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteNode();
                      }}
                      variant={"secondary"}
                      size={"icon-sm"}
                    >
                      <XIcon className="shrink-0" />
                    </Button>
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
                    {isTweet ? (
                      <Icon icon="xLogo" size="16px" originalImage />
                    ) : isYoutube ? (
                      <Icon icon="youtubeLogo" size="22px" originalImage />
                    ) : isChatReference ? (
                      <MessageSquareIcon size="16px" className="shrink-0" />
                    ) : (
                      <AsyncFavicon url={url} />
                    )}
                  </div>
                </>
              </div>
            }
            {
              <span className={cn("text-sm", "memex-reference-title truncate")}>
                <>
                  {isError
                    ? "Reference not found"
                    : isTweet && text
                      ? text
                      : title}
                </>
              </span>
            }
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
};
