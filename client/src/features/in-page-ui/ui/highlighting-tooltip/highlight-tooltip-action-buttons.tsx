import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { Button as ButtonComponent } from "@/features/core/ui/coss/button";
import { Trash2Icon } from "@/features/icons/ui";
import type { ShortcutActionId } from "@app/common/features/users/types";
import type { ReactNode } from "react";
import { DeleteHighlightTooltipContent } from "./delete-highlight-tooltip-content";
import type { HighlightingTooltipLogic } from "./logic";

interface Props {
  logic: HighlightingTooltipLogic;
  portalRoot?: HTMLElement;
  getActionTooltip: (shortcutId: ShortcutActionId) => ReactNode;
  isPendingPdfImageSelection: boolean;
  isDrawingSelector: boolean;
  isExistingHighlight: boolean;
  canDeleteClickedSelector: boolean;
}

export const HighlightTooltipActionButtons = ({
  logic,
  portalRoot,
  getActionTooltip,
  isPendingPdfImageSelection,
  isDrawingSelector,
  isExistingHighlight,
  canDeleteClickedSelector,
}: Props) => (
  <>
    {isPendingPdfImageSelection ? (
      <>
        <LazyTooltip
          render={
            <ButtonComponent
              onClick={() => logic.createHighlight()}
              size={"xs"}
              variant="ghost"
            >
              {"Highlight"}
            </ButtonComponent>
          }
          portalContainer={portalRoot}
          side="top"
          align="center"
          sideOffset={4}
          content={getActionTooltip("createHighlight")}
        />
        <LazyTooltip
          render={
            <ButtonComponent
              onClick={(e) =>
                logic.createHighlight({
                  openEditor: !e.shiftKey,
                  addToActiveEditor: e.shiftKey,
                })
              }
              size={"xs"}
              variant="ghost"
            >
              {"Note"}
            </ButtonComponent>
          }
          portalContainer={portalRoot}
          side="top"
          align="center"
          sideOffset={4}
          content={getActionTooltip("createAnnotation")}
        />
        <LazyTooltip
          render={
            <ButtonComponent
              onClick={() =>
                logic.askAI({
                  source: "highlight-tooltip",
                })
              }
              size={"xs"}
              variant="ghost"
            >
              {"Ask"}
            </ButtonComponent>
          }
          portalContainer={portalRoot}
          side="top"
          align="center"
          sideOffset={4}
          content={getActionTooltip("askAi")}
        />
      </>
    ) : isDrawingSelector ? (
      <>
        <LazyTooltip
          render={
            <ButtonComponent
              onClick={(e) =>
                logic.createHighlight({
                  openEditor: !e.shiftKey,
                  addToActiveEditor: e.shiftKey,
                })
              }
              size={"xs"}
              variant="ghost"
            >
              {"Add Note"}
            </ButtonComponent>
          }
          portalContainer={portalRoot}
          side="top"
          align="center"
          sideOffset={4}
          content={getActionTooltip("createAnnotation")}
        />
      </>
    ) : isExistingHighlight ? (
      <>
        <LazyTooltip
          render={
            <ButtonComponent
              onClick={(e) =>
                logic.createHighlight({
                  openEditor: !e.shiftKey,
                  addToActiveEditor: e.shiftKey,
                })
              }
              size={"xs"}
              variant="ghost"
            >
              {"Add Note"}
            </ButtonComponent>
          }
          portalContainer={portalRoot}
          side="top"
          align="center"
          sideOffset={4}
          content={getActionTooltip("createAnnotation")}
        />
        <LazyTooltip
          render={
            <ButtonComponent
              onClick={() =>
                logic.askAI({
                  source: "highlight-tooltip",
                })
              }
              size={"xs"}
              variant="ghost"
            >
              {"Ask"}
            </ButtonComponent>
          }
          portalContainer={portalRoot}
          side="top"
          align="center"
          sideOffset={4}
          content={getActionTooltip("askAi")}
        />
      </>
    ) : (
      <>
        <LazyTooltip
          render={
            <ButtonComponent
              onClick={(e) =>
                logic.createHighlight({
                  addToActiveEditor: e.shiftKey,
                })
              }
              size={"xs"}
              variant="ghost"
            >
              {"Highlight"}
            </ButtonComponent>
          }
          portalContainer={portalRoot}
          side="top"
          align="center"
          sideOffset={4}
          content={getActionTooltip("createHighlight")}
        />
        <LazyTooltip
          render={
            <ButtonComponent
              onClick={(e) =>
                logic.createHighlight({
                  openEditor: !e.shiftKey,
                  addToActiveEditor: e.shiftKey,
                })
              }
              size={"xs"}
              variant="ghost"
            >
              {"Note"}
            </ButtonComponent>
          }
          portalContainer={portalRoot}
          side="top"
          align="center"
          sideOffset={4}
          content={getActionTooltip("createAnnotation")}
        />
        <LazyTooltip
          render={
            <ButtonComponent
              onClick={() =>
                logic.askAI({
                  source: "highlight-tooltip",
                })
              }
              size={"xs"}
              variant="ghost"
            >
              {"Ask"}
            </ButtonComponent>
          }
          portalContainer={portalRoot}
          side="top"
          align="center"
          sideOffset={4}
          content={getActionTooltip("askAi")}
        />
      </>
    )}
    {canDeleteClickedSelector && (
      <LazyTooltip
        render={
          <ButtonComponent
            onMouseDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
              void logic.deleteHighlight();
            }}
            onClick={(event) => {
              if (event.detail === 0) {
                event.stopPropagation();
                void logic.deleteHighlight();
              }
            }}
            aria-label={"Delete highlight"}
            size={"xs"}
            variant="ghost"
          >
            {<Trash2Icon size="16px" className="shrink-0" />}
          </ButtonComponent>
        }
        portalContainer={portalRoot}
        side="top"
        align="center"
        sideOffset={4}
        content={<DeleteHighlightTooltipContent />}
      />
    )}
  </>
);
