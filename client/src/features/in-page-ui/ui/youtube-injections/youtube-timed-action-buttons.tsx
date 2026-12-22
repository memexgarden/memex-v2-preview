import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { Button as ButtonComponent } from "@/features/core/ui/coss/button";
import { CameraIcon, ClockIcon } from "@/features/icons/ui";
import type { ReactNode } from "react";
import { TimedActionLabel } from "./timed-action-label";
import { ADD_NOTE_BEFORE_PLAYBACK_TOOLTIP } from "./constants";
import type { YouTubeInjectionLogic } from "./youtube-injection-logic";
import type { YouTubeInjectionLogicState } from "./youtube-injection-types";

const DESKTOP_READER_SNAPSHOT_TOOLTIP =
  "install the browser extension to create snapshots of videos";

export const YoutubeAddNoteAction = ({
  label,
  isMobile,
  isEmbedAddNoteDisabled,
  addNoteTooltip,
  noteTimestamp,
  actionTooltipPortalRoot,
  logic,
}: {
  label: string;
  isMobile: boolean;
  isEmbedAddNoteDisabled: boolean;
  addNoteTooltip: ReactNode;
  noteTimestamp: ReactNode;
  actionTooltipPortalRoot: HTMLElement | undefined;
  logic: YouTubeInjectionLogic;
}) => {
  const button = (
    <LazyTooltip
      render={
        <span className={isMobile ? "inline-flex" : "flex w-full min-w-0"} />
      }
      portalContainer={actionTooltipPortalRoot}
      side="bottom"
      align="center"
      sideOffset={4}
      content={isEmbedAddNoteDisabled ? undefined : addNoteTooltip}
    >
      <ButtonComponent
        variant="ghost"
        className={isMobile ? undefined : "w-full min-w-0"}
        size={"sm"}
        onClick={(event) =>
          logic.createAnnotation({
            shiftKey: event.shiftKey,
          })
        }
        disabled={isEmbedAddNoteDisabled}
      >
        <ClockIcon size="16px" className="shrink-0" />
        <span className="truncate">{label}</span>
        <span className="shrink-0 tabular-nums">{noteTimestamp}</span>
      </ButtonComponent>
    </LazyTooltip>
  );

  if (!isEmbedAddNoteDisabled) {
    return button;
  }

  return (
    <LazyTooltip
      render={<span className={"flex w-full"}>{button}</span>}
      portalContainer={actionTooltipPortalRoot}
      side="bottom"
      align="center"
      sideOffset={4}
      content={ADD_NOTE_BEFORE_PLAYBACK_TOOLTIP}
    />
  );
};

export const YoutubeDesktopSnapshotAction = ({
  isViewerYoutubeInjection,
  snapshotTooltip,
  currentTimestamp,
  takeSnapshotLoadState,
  actionTooltipPortalRoot,
  logic,
}: {
  isViewerYoutubeInjection: boolean;
  snapshotTooltip: ReactNode;
  currentTimestamp: string;
  takeSnapshotLoadState: YouTubeInjectionLogicState["takeSnapshotLoadState"];
  actionTooltipPortalRoot: HTMLElement | undefined;
  logic: YouTubeInjectionLogic;
}) => {
  const button = (
    <LazyTooltip
      render={<span className="flex w-full min-w-0" />}
      portalContainer={actionTooltipPortalRoot}
      side="bottom"
      align="center"
      sideOffset={4}
      content={isViewerYoutubeInjection ? undefined : snapshotTooltip}
    >
      <ButtonComponent
        variant="ghost"
        size="sm"
        className="group/timed-action w-full min-w-0"
        onClick={() => logic.takeSnapshot()}
        loading={takeSnapshotLoadState === "running"}
        disabled={isViewerYoutubeInjection}
      >
        {
          <>
            {<CameraIcon size="16px" className="shrink-0" />}
            <TimedActionLabel label="Snapshot" timestamp={currentTimestamp} />
          </>
        }
      </ButtonComponent>
    </LazyTooltip>
  );

  if (!isViewerYoutubeInjection) {
    return button;
  }

  return (
    <LazyTooltip
      render={button}
      portalContainer={actionTooltipPortalRoot}
      side="bottom"
      align="center"
      sideOffset={4}
      content={DESKTOP_READER_SNAPSHOT_TOOLTIP}
    />
  );
};
