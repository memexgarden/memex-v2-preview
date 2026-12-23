import { type ReactNode } from "react";
import { TooltipProvider } from "@/features/core/ui/coss/tooltip";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@/features/core/ui/coss/toggle-group";
import { MobileSheetButton } from "@/features/mobile-bottom-sheet/ui/sheet-button";
import { NotesListLogic } from "./notes-list-logic";
import { AnnotationEntity } from "@app/common/features/page-interactions/types";
import type { IconSource } from "@/features/icons/types";
import { SourceIcon } from "@/features/core/ui/components/source-icon";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { LockKeyholeIcon, UsersIcon } from "@/features/icons/ui";

export const NotePrivacyDesktopAction = ({
  note,
  logic,
}: {
  note: AnnotationEntity;
  logic: NotesListLogic;
}) => {
  const isPrivate = note.private === true;
  const segmentedOptions1: {
    value: "private" | "shared";
    ariaLabel: string;
    label?: ReactNode;
    icon?: IconSource;
    tooltip?: ReactNode;
  }[] = [
    {
      value: "private",
      icon: LockKeyholeIcon,
      ariaLabel: "Private note",
      tooltip: "Make Private",
    },
    {
      value: "shared",
      icon: UsersIcon,
      ariaLabel: "Shared note",
      tooltip: "Make available on shared page links and shared searches",
    },
  ];
  return (
    <div
      role="presentation"
      data-feature-part="NotePrivacyToggleContainer"
      className="flex"
      onClick={(event) => {
        event.stopPropagation();
      }}
    >
      <TooltipProvider>
        <ToggleGroup
          value={[isPrivate ? "private" : "shared"]}
          aria-label={"Note privacy"}
          data-feature-part={"NotePrivacyToggle"}
          onValueChange={(values) =>
            logic.applyNotePrivacyToggleValue(note, values[0])
          }
          className={"flex-none"}
        >
          {" "}
          {segmentedOptions1.map((option) => (
            <LazyTooltip
              key={option.value}
              render={
                <ToggleGroupItem
                  value={option.value}
                  aria-label={option.ariaLabel}
                  onMouseDown={(event) => event.preventDefault()}
                />
              }
              disabled={!option.tooltip}
              side="top"
              align="center"
              sideOffset={4}
              content={option.tooltip}
            >
              {option.icon ? <SourceIcon icon={option.icon} /> : null}
              {null}
            </LazyTooltip>
          ))}
        </ToggleGroup>
      </TooltipProvider>
    </div>
  );
};

export const NotePrivacyMobileAction = ({
  note,
  logic,
}: {
  note: AnnotationEntity;
  logic: NotesListLogic;
}) => {
  const isPrivate = note.private === true;
  const icon = isPrivate ? LockKeyholeIcon : UsersIcon;
  const label = isPrivate
    ? "Make available on shared page links and shared searches"
    : "Make Private";
  return (
    <MobileSheetButton
      onClick={() => {
        void logic.setNotePrivate(note.id, !isPrivate);
      }}
    >
      <SourceIcon icon={icon} size="20px" />
      <span>{label}</span>
    </MobileSheetButton>
  );
};
