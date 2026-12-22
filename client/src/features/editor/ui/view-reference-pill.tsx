import { type FC } from "react";
import { Button } from "@/features/core/ui/coss/button";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { timestampBadgeStyles, pill, primary } from "./node-class-names";
import { NodeViewWrapper } from "@tiptap/react";
import { useLogic } from "@/features/core/logic/use-logic";
import { ReferenceHoverLogic } from "./reference-hover-logic";
import { EyeIcon, XIcon } from "@/features/icons/ui";
import { type MentionPillProps } from "./mention-pill-props";

const ViewReferenceFavicon = (props: { favicon?: unknown }) => {
  const favicon = typeof props.favicon === "string" ? props.favicon.trim() : "";
  if (favicon.length > 0) {
    return (
      <span
        className={cn(
          "text-sm",
          "inline-flex items-center justify-center size-4 shrink-0 overflow-hidden",
        )}
      >
        <>{favicon}</>
      </span>
    );
  }
  return <EyeIcon size="16px" className="shrink-0" />;
};
export const ViewReferencePill: FC<
  MentionPillProps & {
    mode: "big" | "small";
  }
> = ({ node, editor, deleteNode, resolvedData, isLoading, isError, mode }) => {
  const { title, favicon, contentId, type } = {
    ...resolvedData,
    ...node.attrs,
  };
  const { logic: hoverLogic, state: hoverState } = useLogic({
    LogicClass: ReferenceHoverLogic,
    deps: {},
  });
  const { hovered } = hoverState;
  const displayTitle =
    isError || typeof title !== "string" || title.trim().length === 0
      ? "View"
      : title;
  if (mode === "small") {
    return (
      <NodeViewWrapper
        className="memex-reference"
        type={type}
        data-content-id={contentId}
      >
        {
          <span
            className={`${pill} memex-reference-pill--small-content ${timestampBadgeStyles} inline-flex w-fit gap-1.5 max-w-56 mx-0.5 ${primary}`}
          >
            <>
              <ViewReferenceFavicon favicon={favicon} />
              {
                <span className={"max-w-48"}>
                  <>{displayTitle}</>
                </span>
              }
            </>
          </span>
        }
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
              <div
                className={`memex-reference-icon flex items-center justify-center size-5 ${primary}`}
              >
                <>
                  {hovered && editor.isEditable ? (
                    <Button
                      onClick={(event) => {
                        event.stopPropagation();
                        deleteNode();
                      }}
                      variant={"secondary"}
                      size={"icon-sm"}
                    >
                      <XIcon className="shrink-0" />
                    </Button>
                  ) : (
                    <ViewReferenceFavicon favicon={favicon} />
                  )}
                </>
              </div>
            }
            {
              <span className={cn("text-sm", "memex-reference-title truncate")}>
                <>{displayTitle}</>
              </span>
            }
          </>
        </div>
      }
    </NodeViewWrapper>
  );
};
