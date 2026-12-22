import type { ReactNode } from "react";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { Input as TextField } from "@/features/core/ui/coss/input";
import { Button as ButtonComponent } from "@/features/core/ui/coss/button";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { PlusIcon, SearchIcon, XIcon } from "@/features/icons/ui";
import type { PromptTemplatesLogic } from "./prompt-templates-logic";

export function PromptTemplatePickerFooter({
  logic,
  templateWritesDisabled,
  addButtonElement,
  isTemplateSearchVisible,
  templateSearchQuery,
  shouldUseHoverInteractions,
  pickerFooterAction,
  onPickerClose,
}: {
  logic: PromptTemplatesLogic;
  templateWritesDisabled: boolean;
  addButtonElement: HTMLDivElement | null;
  isTemplateSearchVisible: boolean;
  templateSearchQuery: string;
  shouldUseHoverInteractions: boolean;
  pickerFooterAction: ReactNode;
  onPickerClose: (() => void) | undefined;
}) {
  const { pickerFooterSearchRef, pickerFooterSearchInputRef } = logic;

  return (
    <div
      className={cn(
        "z-2 flex flex-none items-center justify-between gap-2 mt-4 pt-3 pr-0 pb-0 pl-0",
        undefined,
      )}
    >
      <div className={cn("flex-none min-w-max", undefined)}>
        <ButtonComponent
          size="sm"
          disabled={templateWritesDisabled}
          onClick={() => logic.addTemplateAndOpenEditor(addButtonElement)}
          variant={"outline"}
        >
          <PlusIcon className="shrink-0" />
          {"Add new"}
        </ButtonComponent>
      </div>
      {isTemplateSearchVisible ? (
        <div
          ref={pickerFooterSearchRef}
          className={cn("flex-auto min-w-0", undefined)}
        >
          <TextField
            size="sm"
            value={templateSearchQuery}
            ref={pickerFooterSearchInputRef}
            placeholder="Search templates"
            onChange={(event) =>
              logic.setTemplateSearchQuery(event.target.value)
            }
          />
        </div>
      ) : (
        <div className={cn("flex-auto min-w-0", undefined)} />
      )}
      <div
        className={cn(
          "flex items-center justify-end gap-2 flex-none",
          undefined,
        )}
      >
        {!isTemplateSearchVisible ? (
          <LazyTooltip
            delay={0}
            closeDelay={0}
            render={
              <ButtonComponent
                aria-label="Search"
                onClick={() => logic.toggleTemplateSearchVisible()}
                variant={"ghost"}
                size="icon-sm"
              >
                <SearchIcon className="shrink-0" />
              </ButtonComponent>
            }
            disabled={!shouldUseHoverInteractions}
            disableHoverablePopup
            placement={"top"}
            offset={4}
            content={"Search"}
          />
        ) : null}
        {pickerFooterAction}
        <LazyTooltip
          delay={0}
          closeDelay={0}
          render={
            <ButtonComponent
              aria-label="Close"
              onClick={onPickerClose}
              variant={"ghost"}
              size="icon-sm"
            >
              <XIcon className="shrink-0" />
            </ButtonComponent>
          }
          disabled={!shouldUseHoverInteractions}
          disableHoverablePopup
          placement={"top"}
          offset={4}
          content={"Close"}
        />
      </div>
    </div>
  );
}
