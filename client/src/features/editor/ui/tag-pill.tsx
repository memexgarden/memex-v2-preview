import { useContext, type FC } from "react";
import { Button } from "@/features/core/ui/coss/button";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { pill, primary } from "./node-class-names";
import { NodeViewWrapper } from "@tiptap/react";
import { MemexEditorContext } from "./contexts";
import { useMemexEditorRuntime } from "./reference-pill-entities";
import { emitScrollToReference } from "./reference-navigation";
import { useLogic } from "@/features/core/logic/use-logic";
import { ReferenceHoverLogic } from "./reference-hover-logic";
import { HashIcon, XIcon } from "@/features/icons/ui";
import { type MentionPillProps } from "./mention-pill-props";

export const TagPill: FC<
  MentionPillProps & {
    mode: "big" | "small";
  }
> = ({ node, editor, deleteNode, resolvedData, isLoading, isError, mode }) => {
  const { highlight, title, favicon, contentId, selectorId, tagId } = {
    ...node.attrs,
    ...resolvedData,
  };
  const { logic: hoverLogic, state: hoverState } = useLogic({
    LogicClass: ReferenceHoverLogic,
    deps: {},
  });
  const { hovered } = hoverState;
  const { iconRef } = hoverLogic;
  const isEditable = editor.isEditable;
  const { globalLogic, services } = useMemexEditorRuntime();
  const { highlightQuery } = useContext(MemexEditorContext);
  const handleScrollToHighlight = () => {
    if (!selectorId) return;
    emitScrollToReference({
      globalLogic,
      runtimeConfig: services.runtimeConfig,
      contentId,
    });
  };
  return (
    <NodeViewWrapper
      className="memex-reference"
      type="text-selector"
      data-content-id={contentId}
    >
      {
        <div
          ref={iconRef}
          onMouseEnter={() => hoverLogic.setHovered(true)}
          onMouseLeave={() => hoverLogic.setHovered(false)}
          className={cn(
            "group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 memex-reference-pill bg-muted",
            `memex-reference-pill--tag mr-1 my-0 ml-0 text-sm text-muted-foreground inline-flex py-0 px-1.5 w-fit h-6 items-center justify-center gap-1 ${primary}`,
          )}
        >
          <>
            {
              <Button
                data-reference-primary-action={true}
                onClick={handleScrollToHighlight}
                variant={"ghost"}
                size="icon-xs"
                aria-label={"Open highlight reference"}
              />
            }

            {hovered && isEditable ? (
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  deleteNode();
                }}
                aria-label="Remove highlight reference"
              >
                <XIcon size="12px" className="shrink-0" />
              </Button>
            ) : (
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  deleteNode();
                }}
                aria-label="Remove highlight reference"
              >
                <HashIcon size="12px" className="shrink-0" />
              </Button>
            )}
            <span>{title}</span>
          </>
        </div>
      }
    </NodeViewWrapper>
  );
};
