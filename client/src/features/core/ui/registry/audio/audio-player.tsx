import { cn } from "../../coss/lib/utils.js";
import type { KeyboardEvent, ReactNode } from "react";
import { Pause, Play } from "lucide-react";
import { clamp } from "../../vendor/audiocn/lib/audio/decibels.js";
import { formatTime } from "../../vendor/audiocn/lib/audio/time.js";
import { Button } from "../../coss/button.js";
import { Slider } from "../../coss/slider.js";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../../coss/tooltip.js";
import { Waveform, type WaveformProps } from "./waveform.js";

interface PlaybackProps {
  durationMs: number;
  positionMs: number;
  playing: boolean;
  onToggle: () => void;
  onSeek: (positionMs: number) => void;
}

export type AudioPlayerProps = WaveformProps & {
  stepMs?: number;
  timeLabel?: ReactNode;
} & (
    | (PlaybackProps & { disabled?: false })
    | {
        disabled: true;
        playing?: never;
        onToggle?: never;
        onSeek?: never;
      }
  );

export function AudioPlayer({
  label,
  className,
  bars,
  durationMs = 0,
  positionMs = 0,
  marks,
  playing,
  stepMs = 5000,
  timeLabel,
  disabled = false,
  onToggle,
  onSeek,
}: AudioPlayerProps) {
  const duration = Number.isFinite(durationMs) ? Math.max(0, durationMs) : 0;
  const position = Number.isFinite(positionMs)
    ? clamp(positionMs, 0, duration)
    : 0;
  const unavailable = disabled || duration <= 0;
  const seekStep = Number.isFinite(stepMs) && stepMs > 0 ? stepMs : 5000;
  // oxlint-disable-next-line stack/render-handler-logic -- A presentational part has no Logic. The handler only maps a key to a position.
  const seekWithKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (unavailable) {
      return;
    }
    const amount = seekStep * (event.shiftKey ? 10 : 1);
    const targets: Record<string, number> = {
      ArrowLeft: position - amount,
      ArrowDown: position - amount,
      ArrowRight: position + amount,
      ArrowUp: position + amount,
      PageDown: position - seekStep * 10,
      PageUp: position + seekStep * 10,
      Home: 0,
      End: duration,
    };
    const target = targets[event.key];
    if (target !== undefined) {
      event.preventDefault();
      event.stopPropagation();
      onSeek?.(clamp(target, 0, duration));
    }
  };
  if (unavailable) {
    return (
      <div className={cn("grid gap-2", className)}>
        <Waveform label={`${label} waveform`} bars={[]} />
        <span className="text-sm text-muted-foreground">Audio unavailable</span>
      </div>
    );
  }
  const action = playing ? "Pause the audio" : "Play the audio";
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              onClick={onToggle}
              aria-label={action}
              size="icon-sm"
              variant="outline"
            >
              {playing ? (
                <Pause aria-hidden="true" />
              ) : (
                <Play aria-hidden="true" />
              )}
            </Button>
          }
        />
        <TooltipPopup side="bottom">{action}</TooltipPopup>
      </Tooltip>
      <div className="grid flex-1 gap-2" onKeyDownCapture={seekWithKey}>
        <Waveform
          label={`${label} waveform`}
          bars={bars}
          durationMs={duration}
          positionMs={position}
          marks={marks}
        />
        <Slider
          min={0}
          max={Math.max(duration / 1000, 0.001)}
          step={0.001}
          largeStep={(seekStep * 10) / 1000}
          value={[position / 1000]}
          format={{
            style: "unit",
            unit: "second",
            unitDisplay: "long",
            maximumFractionDigits: 0,
          }}
          getAriaLabel={() => label}
          onValueChange={(value) =>
            onSeek?.((Array.isArray(value) ? (value[0] ?? 0) : value) * 1000)
          }
        />
      </div>
      <span
        className={cn(
          "text-xs text-muted-foreground tabular-nums",
          timeLabel === undefined ? "whitespace-nowrap" : "min-w-0 text-end",
        )}
      >
        {timeLabel === undefined
          ? `${formatTime(position / 1000)} / ${formatTime(duration / 1000)}`
          : timeLabel}
      </span>
    </div>
  );
}
