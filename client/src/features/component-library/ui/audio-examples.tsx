import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { Button } from "../../core/ui/coss/button.js";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "../../core/ui/coss/card.js";
import { AudioPlayer } from "../../core/ui/registry/audio/audio-player.js";
import {
  LiveWaveform,
  type LiveWaveformProps,
} from "../../core/ui/registry/audio/live-waveform.js";
import { Waveform } from "../../core/ui/registry/audio/waveform.js";
import type { ComponentLibraryLogic } from "./component-library-logic.js";

const BARS = Array.from(
  { length: 100 },
  (_, index) => 0.15 + Math.abs(Math.sin(index * 0.7)) * 0.75,
);

const MARKS = [30000];

const LIVE_SOURCE: NonNullable<LiveWaveformProps["source"]> = {
  subscribe(listener) {
    listener({
      bands: new Float32Array(0),
      history: Float32Array.from(BARS),
      historyStart: 0,
      historyLength: BARS.length,
      peakDb: -3,
    });
    return () => {};
  },
};

export function AudioExamples({ logic }: { logic: ComponentLibraryLogic }) {
  const state = useLogicState(logic);
  return (
    <section aria-label="Audio">
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Audio</h2>
          </CardTitle>
          <CardDescription>
            Waveforms and controlled playback with fake levels. No microphone or
            audio file is used. Play changes only the button. The fake audio
            does not move.
          </CardDescription>
        </CardHeader>
        <CardPanel className="flex flex-col gap-4">
          <div className="grid gap-2">
            <h3 className="text-sm font-medium">Waveform</h3>
            <Waveform
              label="Sample waveform"
              bars={BARS}
              durationMs={60000}
              positionMs={20000}
              marks={MARKS}
            />
          </div>
          <div className="grid gap-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-medium">Live waveform</h3>
              <Button
                size="sm"
                variant="outline"
                onClick={() => logic.toggleLiveAudio()}
              >
                {state.liveAudioPaused ? "Resume waveform" : "Pause waveform"}
              </Button>
            </div>
            <LiveWaveform
              label={
                state.liveAudioPaused
                  ? "Paused live waveform"
                  : "Running live waveform"
              }
              paused={state.liveAudioPaused}
              source={LIVE_SOURCE}
              getLevel={() => logic.sampleAudioLevel()}
            />
          </div>
          <section aria-label="Audio player" className="grid gap-2">
            <h3 className="text-sm font-medium">Audio player</h3>
            <AudioPlayer
              label="Sample audio position"
              bars={BARS}
              durationMs={60000}
              positionMs={state.audioPositionMs}
              playing={state.audioPlaying}
              onToggle={() => logic.toggleAudio()}
              onSeek={(position) => logic.seekAudio(position)}
            />
          </section>
          <section
            aria-label="Audio player with a custom time label"
            className="grid gap-2"
          >
            <h3 className="text-sm font-medium">
              Audio player with a custom time label
            </h3>
            <AudioPlayer
              label="Recording audio time"
              bars={BARS}
              durationMs={60000}
              positionMs={state.audioPositionMs}
              timeLabel={`Session ${Math.floor(state.audioPositionMs / 1000) + 30} / 90 s`}
              playing={state.audioPlaying}
              onToggle={() => logic.toggleAudio()}
              onSeek={(position) => logic.seekAudio(position)}
            />
          </section>
          <div className="grid gap-2">
            <h3 className="text-sm font-medium">Unavailable audio</h3>
            <AudioPlayer
              label="Unavailable audio position"
              bars={[]}
              durationMs={0}
              positionMs={0}
              disabled
            />
          </div>
        </CardPanel>
      </Card>
    </section>
  );
}
