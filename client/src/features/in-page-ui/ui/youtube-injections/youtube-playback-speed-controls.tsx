import { cn } from "@/features/core/ui/coss/lib/utils";
import { Slider } from "@/features/core/ui/coss/slider";
import { Button as ButtonComponent } from "@/features/core/ui/coss/button";
import { MinusIcon, GaugeIcon, PlusIcon } from "@/features/icons";
import {
  MAX_PLAYBACK_SPEED,
  MIN_PLAYBACK_SPEED,
  PLAYBACK_SPEED_STEP,
} from "./youtube-injection-logic";

const formatPlaybackSpeed = (speed: number) =>
  Number.isInteger(speed)
    ? speed.toString()
    : speed.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");

export const PlaybackSpeedSlider = ({
  isMobileInjection,
  playbackSpeed,
  setPlaybackSpeed,
}: {
  isMobileInjection: boolean;
  playbackSpeed: number;
  setPlaybackSpeed: (speed: number) => void;
}) => (
  <div
    className={cn(
      `min-h-12 box-border flex items-center gap-2 py-2 px-4 bg-background ${(isMobileInjection ? "mobile" : "popout") === "mobile" ? "border-b" : "border-b-0"}`,
    )}
  >
    <ButtonComponent
      variant="ghost"
      size="icon-sm"
      className="shrink-0"
      aria-label={"Decrease speed"}
      onClick={() => setPlaybackSpeed(playbackSpeed - PLAYBACK_SPEED_STEP)}
      disabled={playbackSpeed <= MIN_PLAYBACK_SPEED}
    >
      {<MinusIcon size="16px" className="shrink-0" />}
    </ButtonComponent>
    <Slider
      min={MIN_PLAYBACK_SPEED}
      max={MAX_PLAYBACK_SPEED}
      step={PLAYBACK_SPEED_STEP}
      value={playbackSpeed}
      onValueChange={(value) =>
        setPlaybackSpeed(typeof value === "number" ? value : value[0])
      }
      className="flex-1 w-full min-w-0"
    ></Slider>
    <ButtonComponent
      variant="ghost"
      size="icon-sm"
      className="shrink-0"
      aria-label={"Increase speed"}
      onClick={() => setPlaybackSpeed(playbackSpeed + PLAYBACK_SPEED_STEP)}
      disabled={playbackSpeed >= MAX_PLAYBACK_SPEED}
    >
      {<PlusIcon size="16px" className="shrink-0" />}
    </ButtonComponent>
    <span className="w-10.5 min-w-10.5 shrink-0 text-xs font-semibold text-muted-foreground text-right">
      {formatPlaybackSpeed(playbackSpeed)}x
    </span>
  </div>
);

export const DesktopPlaybackSpeedControl = ({
  playbackSpeed,
  setPlaybackSpeed,
  speedControlsPinned,
  onToggleSpeedControls,
}: {
  playbackSpeed: number;
  setPlaybackSpeed: (speed: number) => void;
  speedControlsPinned: boolean;
  onToggleSpeedControls: () => void;
}) => (
  <div
    className="group relative flex min-w-0"
    data-pinned={speedControlsPinned || undefined}
  >
    <ButtonComponent
      variant="ghost"
      size="sm"
      className="w-full min-w-0"
      aria-label={`Playback speed: ${formatPlaybackSpeed(playbackSpeed)} times`}
      aria-pressed={speedControlsPinned}
      onClick={onToggleSpeedControls}
    >
      <GaugeIcon size="16px" className="shrink-0" />
      <span className="group-hover:hidden group-focus-within:hidden group-data-pinned:hidden">
        {playbackSpeed === 1
          ? "Speed"
          : `${formatPlaybackSpeed(playbackSpeed)}×`}
      </span>
      <span className="hidden tabular-nums group-hover:inline group-focus-within:inline group-data-pinned:inline">
        {formatPlaybackSpeed(playbackSpeed)}×
      </span>
    </ButtonComponent>
    <div className="pointer-events-none absolute inset-0 flex items-center justify-between opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 group-data-pinned:opacity-100 motion-reduce:transition-none">
      <ButtonComponent
        variant="ghost"
        size="icon-sm"
        className="group-hover:pointer-events-auto group-focus-within:pointer-events-auto group-data-pinned:pointer-events-auto"
        aria-label="Decrease speed"
        onClick={() => setPlaybackSpeed(playbackSpeed - PLAYBACK_SPEED_STEP)}
        disabled={playbackSpeed <= MIN_PLAYBACK_SPEED}
      >
        <MinusIcon size="16px" className="shrink-0" />
      </ButtonComponent>
      <ButtonComponent
        variant="ghost"
        size="icon-sm"
        className="group-hover:pointer-events-auto group-focus-within:pointer-events-auto group-data-pinned:pointer-events-auto"
        aria-label="Increase speed"
        onClick={() => setPlaybackSpeed(playbackSpeed + PLAYBACK_SPEED_STEP)}
        disabled={playbackSpeed >= MAX_PLAYBACK_SPEED}
      >
        <PlusIcon size="16px" className="shrink-0" />
      </ButtonComponent>
    </div>
  </div>
);
