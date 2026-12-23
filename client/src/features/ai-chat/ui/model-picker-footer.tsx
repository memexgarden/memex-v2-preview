import { Button } from "@/features/core/ui/coss/button";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/features/core/ui/coss/segmented-control";
import { Spinner } from "@/features/core/ui/coss/spinner";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { RefreshCwIcon, ZapIcon } from "@/features/icons/ui";
import type { AIChatModelSpeed } from "@app/common/features/ai-chat/types";
import type { AIChatModelSelectorDropdownLogic } from "./ai-chat-model-selector-dropdown-logic";

export const ModelPickerFooter = (props: {
  logic: AIChatModelSelectorDropdownLogic;
  displayedSpeed: AIChatModelSpeed;
  supportsFastMode: boolean;
  canSelectSpeed: boolean;
  canRefreshModels: boolean;
  isRefreshingModels: boolean | undefined;
}) => {
  const { logic, displayedSpeed } = props;
  return (
    <div className="flex items-center justify-between gap-2 p-2">
      {props.canSelectSpeed ? (
        <SegmentedControl aria-label="Speed" role="group" size="sm">
          <SegmentedControlItem
            aria-pressed={displayedSpeed === "standard"}
            data-checked={displayedSpeed === "standard" ? "" : undefined}
            onClick={() => logic.selectSpeed("standard")}
          >
            Standard
          </SegmentedControlItem>
          {props.supportsFastMode ? (
            <SegmentedControlItem
              aria-pressed={displayedSpeed === "fast"}
              data-checked={displayedSpeed === "fast" ? "" : undefined}
              onClick={() => logic.selectSpeed("fast")}
            >
              <ZapIcon />
              Fast
            </SegmentedControlItem>
          ) : (
            <LazyTooltip
              render={<span className="inline-flex" />}
              placement="top"
              content="The selected model doesn't offer fast mode on this account."
            >
              <SegmentedControlItem aria-label="Fast mode unavailable" disabled>
                <ZapIcon />
                Fast
              </SegmentedControlItem>
            </LazyTooltip>
          )}
        </SegmentedControl>
      ) : (
        <span />
      )}
      {props.canRefreshModels ? (
        <Button
          variant="ghost"
          size="sm"
          disabled={props.isRefreshingModels}
          onClick={logic.refreshModels}
        >
          {props.isRefreshingModels ? <Spinner /> : <RefreshCwIcon />}
          Refresh
        </Button>
      ) : null}
    </div>
  );
};
