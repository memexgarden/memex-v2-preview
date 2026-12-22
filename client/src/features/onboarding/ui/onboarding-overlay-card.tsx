import { cn } from "@/features/core/ui/coss/lib/utils";
import { Button } from "@/features/core/ui/coss/button";
import { Card } from "@/features/core/ui/coss/card";
import { Alert, AlertDescription } from "@/features/core/ui/coss/alert";
import {
  type TutorialOption,
  type OverlayCardPosition,
  ONBOARDING_PROGRESS_OVERLAY_Z_INDEX,
  getDefaultExpandedOptionId,
} from "./resume-overlay-layout";
import type { FC, ReactNode } from "react";
import { KeyDisplay } from "@/features/keyboard-shortcuts/ui/key-display";
import { useLogic } from "@/features/core/logic/use-logic";
import { DraggableOverlayLogic } from "./draggable-overlay-logic";
import { OnboardingOverlayCardLogic } from "./onboarding-overlay-card-logic";
import type { OnboardingCardAnchorPosition } from "../utils/card-anchor-position";
import { doesCurrentPageMatchTutorialUrl } from "../utils/tutorial-pages";

type OnboardingCardAction = {
  label: string;
  variant: "primary" | "secondary";
  size?: "xs" | "sm" | "md" | "lg";
  disabled?: boolean;
  loading?: boolean;
  onClick: () => void;
};

export type OnboardingCardConfig = {
  options: TutorialOption[];
  actions: OnboardingCardAction[];
  actionAlign?: "spread" | "right";
};

export const OnboardingOverlayCard: FC<{
  config: OnboardingCardConfig;
  currentHref: string;
  headerAction: ReactNode;
  actionError?: string | null;
  position?: OverlayCardPosition;
  anchorPosition?: OnboardingCardAnchorPosition | null;
}> = ({
  config,
  currentHref,
  headerAction,
  actionError,
  position = "bottom-left",
  anchorPosition,
}) => {
  const { logic: dragLogic, state: dragState } = useLogic({
    LogicClass: DraggableOverlayLogic,
    deps: { browserWindow: typeof window === "undefined" ? null : window },
  });
  const optionStateSignature = config.options
    .map((option) => `${option.id}:${option.state}:${option.url}`)
    .join("|");
  const { logic: cardLogic, state: cardState } = useLogic({
    LogicClass: OnboardingOverlayCardLogic,
    deps: {},
    inputs: { currentHref, optionStateSignature },
  });
  const resolvedExpandedOptionId =
    config.options.find((option) => option.id === cardState.expandedOptionId)
      ?.id ?? getDefaultExpandedOptionId(config.options);

  return (
    <Card
      className={cn(
        "fixed bottom-12.5 w-90",
        position === "bottom-right" ? "right-5" : "left-5",
      )}
      onMouseDown={dragLogic.handleMouseDown}
      style={{
        maxWidth: "calc(100vw - 40px)",
        zIndex: ONBOARDING_PROGRESS_OVERLAY_Z_INDEX,
        ...(anchorPosition != null
          ? {
              left: anchorPosition.left,
              right: "auto",
              top: anchorPosition.top ?? "auto",
              bottom: anchorPosition.bottom ?? "auto",
            }
          : {}),
        transform: `translate(${dragState.offsetX}px, ${-dragState.offsetY}px)`,
      }}
    >
      <div className="flex items-start justify-between gap-4 mb-3">
        <div className="flex flex-col pl-1">
          <h3 className="m-0 text-xl">Memex Onboarding</h3>
        </div>
        {headerAction}
      </div>
      <div className="flex flex-col gap-2.5 mb-4">
        {config.options.map((option) => {
          const isCompleted = option.state === "completed";
          const isExpanded = resolvedExpandedOptionId === option.id;
          const isCurrentPage = doesCurrentPageMatchTutorialUrl({
            currentHref,
            tutorialUrl: option.url,
          });

          return (
            <Card className="" data-drag-exclude="true" key={option.id}>
              <Button
                variant="ghost"
                className="w-full justify-between mb-2"
                aria-label={`Show ${option.title} instructions`}
                aria-expanded={isExpanded}
                onClick={() => cardLogic.expandOption(option.id)}
              >
                <div className="flex items-center gap-2.5">
                  <span
                    className={cn(
                      "size-2.5 shrink-0 rounded-full",
                      isCompleted
                        ? "bg-primary"
                        : option.state === "in_progress"
                          ? "bg-primary"
                          : "bg-muted",
                    )}
                    aria-label={
                      isCompleted
                        ? "Done"
                        : option.state === "in_progress"
                          ? "In progress"
                          : "Upcoming"
                    }
                  />
                  <h4 className="m-0 text-sm">{option.title}</h4>
                </div>
                {(isExpanded || isCompleted) &&
                  option.hotkey != null &&
                  option.hotkey.length > 0 && (
                    <KeyDisplay keys={option.hotkey} />
                  )}
              </Button>
              {isExpanded && (
                <div className="flex flex-col gap-2.5">
                  <div className="m-0">{option.instruction}</div>
                  {!isCurrentPage && (
                    <div className="flex justify-end">
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={(event) => {
                          event.stopPropagation();
                          window.location.assign(option.url);
                        }}
                      >
                        {"Open"}
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </Card>
          );
        })}
      </div>
      {actionError && (
        <Alert variant="error">
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      )}
      <div
        className="flex justify-between items-center gap-2.5 mt-3 empty:hidden *:flex-none"
        data-drag-exclude="true"
      >
        {config.actions.map((action) => (
          <div
            className={cn(
              "flex flex-1",
              action.label === "Previous" ? "justify-start" : "justify-end",
            )}
            key={action.label}
          >
            <Button
              className="cursor-pointer"
              variant={action.variant === "primary" ? "default" : "outline"}
              size={action.size === "md" ? "default" : action.size}
              disabled={action.disabled}
              loading={action.loading}
              onClick={action.onClick}
            >
              {action.label}
            </Button>
          </div>
        ))}
      </div>
    </Card>
  );
};
