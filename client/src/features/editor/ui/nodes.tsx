import { TextSelectorMarkdownQuote } from "./text-selector-markdown";
import { Node, mergeAttributes } from "@tiptap/core";
import { ReactNodeViewRenderer } from "@tiptap/react";
import {
  commonAttrs,
  userAttrs,
  createParseHTML,
  createRenderHTML,
} from "./mention-node-schema";
import { InlineUserLabel } from "./inline-user-label";

export { TextSelectorMarkdownQuote };
export {
  getAnnotationScrollTargetId,
  seekTranscriptReferenceOnCurrentPage,
} from "./reference-navigation";
import { useContext, useSyncExternalStore, type FC } from "react";
import { NodeViewWrapper } from "@tiptap/react";
import {
  ExternalReferenceCountersContext,
  DepthContext,
  MemexEditorContext,
} from "./contexts";
import {
  useMemexEditorRuntime,
  useReferencePillContentEntities,
} from "./reference-pill-entities";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { MemexReferenceChip } from "./reference-chip";
import { type ReferenceNodeViewProps } from "../reference-node-view";
import { YOUTUBE_TIMESTAMP_REFERENCE_TYPES } from "./youtube-reference-logic";
import { shouldHideCurrentContentReferenceBlock } from "./reference-identity-logic";
import { type MentionPillProps } from "./mention-pill-props";
import { EverythingMemexPill } from "./everything-memex-pill";
import { YoutubePill } from "./youtube-pill";
import { ImagePill } from "./image-pill";
import { TextSelectorPill } from "./text-selector-pill";
import { TagPill } from "./tag-pill";
import { ViewReferencePill } from "./view-reference-pill";
import { ContentReferencePill } from "./content-reference-pill";
import { AnnotationsPill } from "./annotations-pill";
import { Button } from "@/features/core/ui/coss/button";
import { Badge } from "@/features/core/ui/coss/badge";
import { primary } from "./node-class-names";
import { createReferenceNavigation } from "./reference-navigation";
import { useLogic } from "@/features/core/logic/use-logic";
import { ReferenceHoverLogic } from "./nodes-logic";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { PencilIcon, XIcon } from "@/features/icons";

const createMentionDispatcher = (isBlock: boolean) => {
  const MentionDispatcher: FC<ReferenceNodeViewProps> = (props) => {
    const currentDepth = useContext(DepthContext);
    const editorContext = useContext(MemexEditorContext);
    const runtime = useMemexEditorRuntime();
    const globalState = useLogicState(runtime.globalLogic);
    const type = props.node.attrs.referenceType as string;
    const renderType = props.node.attrs.renderType as "big" | "small";
    const resolvedData = props.node.attrs;
    const isLoading = Boolean(props.node.attrs.isLoading);
    const isError = Boolean(props.node.attrs.isError);
    const contentId =
      typeof props.node.attrs.contentId === "string"
        ? props.node.attrs.contentId
        : undefined;
    const externalReferenceCounters = useContext(
      ExternalReferenceCountersContext,
    );
    const checksCurrentContent =
      isBlock &&
      editorContext.editorContext === "notes" &&
      !YOUTUBE_TIMESTAMP_REFERENCE_TYPES.has(type);
    const currentContentEntityId =
      editorContext.currentContentEntityId ??
      (checksCurrentContent &&
      typeof globalState.currentContentEntity === "string"
        ? globalState.currentContentEntity
        : undefined);
    const contentEntities = useReferencePillContentEntities(
      checksCurrentContent ? [contentId, currentContentEntityId] : [],
    );
    if (
      checksCurrentContent &&
      shouldHideCurrentContentReferenceBlock({
        isBlock,
        contentEntities,
        currentContentEntityId,
        referenceContentId: contentId,
      })
    ) {
      return (
        <NodeViewWrapper
          data-hidden-current-content-reference="true"
          className="hidden"
          style={{
            display: "none",
          }}
        />
      );
    }
    if (!isBlock || editorContext.editorContext === "agent-chat") {
      return (
        <NodeViewWrapper
          as={isBlock ? "div" : "span"}
          className={isBlock ? "min-w-0" : "inline"}
        >
          <MemexReferenceChip
            contentId={contentId ?? ""}
            attrs={props.node.attrs}
            {...(contentId != null &&
            externalReferenceCounters?.[contentId] != null
              ? { counter: externalReferenceCounters[contentId] }
              : {})}
          />
        </NodeViewWrapper>
      );
    }
    if (isBlock && currentDepth >= 1 && type === "annotation") {
      return (
        <NodeViewWrapper>
          {isLoading ? (
            <div
              data-reference-loading={"true"}
              className={
                "inline-flex items-center gap-1 cursor-default min-w-5 min-h-4 bg-muted"
              }
            />
          ) : (
            <div
              data-reference-loading={undefined}
              className={
                "inline-flex items-center gap-1 cursor-default bg-muted"
              }
            >
              <>
                <span className={"text-sm"}>{"🔗"}</span>
              </>
            </div>
          )}
        </NodeViewWrapper>
      );
    }
    const childProps: MentionPillProps = {
      ...props,
      resolvedData,
      isLoading,
      isError,
      resolvedType: type,
    };
    const pillContent = (() => {
      if (props.node.attrs.contentId === "everythingMemex") {
        return <EverythingMemexPill {...childProps} mode={renderType} />;
      }
      switch (type) {
        case "video_transcript":
        case "transcript-segment":
        case "youtube-segment":
        case "youtube-screenshot":
        case "youtube-range-selector":
          return <YoutubePill {...childProps} mode={renderType} />;
        case "image":
          return <ImagePill {...childProps} mode={renderType} />;
        case "drawing":
          return <DrawingPill {...childProps} />;
        case "page-segment":
        case "text-selector":
          return <TextSelectorPill {...childProps} mode={renderType} />;
        case "annotation":
          return <AnnotationsPill {...childProps} mode={renderType} />;
        case "page":
        case "web":
        case "twitter":
        case "youtube":
        case "youtubeShorts":
        case "chat-message":
          return <ContentReferencePill {...childProps} mode={renderType} />;
        case "tag":
          return <TagPill {...childProps} mode={renderType} />;
        case "view":
          return <ViewReferencePill {...childProps} mode={renderType} />;
        default:
          return <ContentReferencePill {...childProps} mode={renderType} />;
      }
    })();
    return pillContent;
  };
  return MentionDispatcher;
};
export const InlineMentionDispatcher = createMentionDispatcher(false);
export const BlockMentionDispatcher = createMentionDispatcher(true);
export const InlineMention = Node.create({
  name: "memex-inline-reference",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes() {
    return commonAttrs;
  },
  parseHTML() {
    return [
      ...createParseHTML('span[data-type="memex-reference"]'),
      ...createParseHTML('span[data-type="memex-inline-reference"]'),
    ];
  },
  renderHTML: createRenderHTML("span", "memex-reference", "memex-reference"),
  addNodeView() {
    return ReactNodeViewRenderer(InlineMentionDispatcher);
  },
});
export const InlineUser = Node.create({
  name: "memex-inline-user",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes() {
    return userAttrs;
  },
  parseHTML() {
    return [
      {
        tag: 'span[data-type="memex-inline-user"]',
        getAttrs: (node: unknown) => {
          if (typeof node === "string") return false;
          const element = node as HTMLElement;
          return {
            userId: element.getAttribute("data-user-id") || null,
            fallbackName: element.getAttribute("data-fallback-name") || null,
            avatarSrc: element.getAttribute("data-avatar-src") || null,
          };
        },
      },
    ];
  },
  renderHTML({ HTMLAttributes, node }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        "data-type": "memex-inline-user",
        "data-user-id": node.attrs.userId,
        "data-fallback-name": node.attrs.fallbackName,
        "data-avatar-src": node.attrs.avatarSrc,
      }),
    ];
  },
  addNodeView() {
    return ReactNodeViewRenderer(InlineUserLabel);
  },
});
export const BlockMention = Node.create({
  name: "memex-block-reference",
  group: "block",
  inline: false,
  content: "",
  atom: true,
  defining: true,
  isolating: true,
  selectable: false,
  draggable: true,
  addAttributes() {
    return commonAttrs;
  },
  parseHTML() {
    return [
      ...createParseHTML('div[data-type="memex-reference"]'),
      ...createParseHTML('div[data-type="memex-block-reference"]'),
    ];
  },
  renderHTML: createRenderHTML(
    "div",
    "memex-reference",
    "memex-reference full-width-block",
    "display: flex",
  ),
  addNodeView() {
    return ReactNodeViewRenderer(BlockMentionDispatcher);
  },
});

const DrawingPill: FC<MentionPillProps> = ({
  node,
  editor,
  deleteNode,
  resolvedData,
}) => {
  const { browserDeviceInfo } = useMemexEditorRuntime().uiCapabilities.editor;
  const tooltipDeviceInfo = useSyncExternalStore(
    browserDeviceInfo.subscribe,
    browserDeviceInfo.getSnapshot,
    browserDeviceInfo.getServerSnapshot,
  );

  const { logic: hoverLogic, state: hoverState } = useLogic({
    LogicClass: ReferenceHoverLogic,
    deps: {},
  });
  const { hovered } = hoverState;
  const { globalLogic, services } = useMemexEditorRuntime();
  const contentId =
    (node.attrs.contentId as string | null) ??
    (resolvedData?.contentId as string | null);
  const showRemoveDrawing = hovered && editor.isEditable;
  return (
    <NodeViewWrapper
      className="memex-reference"
      type="drawing"
      data-content-id={contentId}
    >
      <LazyTooltip
        delay={0}
        closeDelay={0}
        render={
          <Badge
            onMouseEnter={() => hoverLogic.setHovered(true)}
            onMouseLeave={() => hoverLogic.setHovered(false)}
            className={`inline-flex items-center justify-center h-6 mx-0.5 p-0 ${primary}`}
          >
            <>
              {
                <Button
                  data-reference-primary-action={true}
                  onClick={(event) =>
                    hoverLogic.scrollToReferenceFromEvent(event, {
                      contentId,
                      navigation: createReferenceNavigation(globalLogic),
                      runtimeConfig: services.runtimeConfig,
                    })
                  }
                  variant={"ghost"}
                  size="icon-xs"
                  aria-label={"Show drawing"}
                />
              }

              {showRemoveDrawing ? (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    deleteNode();
                  }}
                  aria-label="Remove drawing"
                >
                  <XIcon size="12px" className="shrink-0" />
                </Button>
              ) : (
                <PencilIcon size="14px" className="shrink-0" />
              )}
            </>
          </Badge>
        }
        disabled={!tooltipDeviceInfo.shouldUseHoverInteractions}
        disableHoverablePopup
        content={"Show drawing"}
      />
    </NodeViewWrapper>
  );
};
