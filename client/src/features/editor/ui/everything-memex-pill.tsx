import { useSyncExternalStore, type FC } from "react";
import { Button } from "@/features/core/ui/coss/button";
import { Badge } from "@/features/core/ui/coss/badge";
import { NodeViewWrapper } from "@tiptap/react";
import Icon from "@/features/core/ui/components/icon";
import { useMemexEditorRuntime } from "./reference-pill-entities";
import { useLogic } from "@/features/core/logic/use-logic";
import { EverythingMemexPillLogic } from "./everything-memex-pill-logic";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { XIcon } from "@/features/icons/ui";
import { type MentionPillProps } from "./mention-pill-props";

export const EverythingMemexPill: FC<
  MentionPillProps & {
    mode: "big" | "small";
  }
> = ({ node, editor, deleteNode, resolvedData, mode }) => {
  const { browserDeviceInfo } = useMemexEditorRuntime().uiCapabilities.editor;
  const tooltipDeviceInfo = useSyncExternalStore(
    browserDeviceInfo.subscribe,
    browserDeviceInfo.getSnapshot,
    browserDeviceInfo.getServerSnapshot,
  );

  const { title, contentId } = {
    ...node.attrs,
    ...resolvedData,
  };
  const logicInputs1 = {
    editor,
    deleteNode,
  };
  const { logic, state } = useLogic({
    LogicClass: EverythingMemexPillLogic,
    deps: {},
    inputs: logicInputs1,
  });
  const { iconRef } = logic;
  const isEditable = editor.isEditable;

  return (
    <NodeViewWrapper
      className="memex-reference"
      type="everything-memex"
      data-content-id={contentId}
    >
      <LazyTooltip
        delay={0}
        closeDelay={0}
        render={
          <Badge
            render={<div />}
            ref={iconRef}
            onMouseEnter={logic.handleMouseEnter}
            onMouseLeave={logic.handleMouseLeave}
            className={
              "inline-flex items-center gap-0.5 cursor-default select-none align-middle mx-0.5 mt-0 mb-2"
            }
          >
            <>
              {state.hovered && isEditable ? (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={logic.handleRemove}
                  aria-label="Remove mention"
                >
                  <XIcon size="18px" className="shrink-0" />
                </Button>
              ) : (
                <Icon originalImage icon={"memexLogo"} size="18px" />
              )}
              <span>{title}</span>
            </>
          </Badge>
        }
        disabled={!tooltipDeviceInfo.shouldUseHoverInteractions}
        disableHoverablePopup
        side={"bottom"}
        content={
          <span>
            Based on the rest of your prompt,
            <br />
            we include your most relevant saves.
          </span>
        }
      />
    </NodeViewWrapper>
  );
};
