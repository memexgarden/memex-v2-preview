import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { VoiceCaptureService } from "../../services/voice-capture-service";
import type { EditorVoiceInputLogicProps } from "../../types";
import { EditorVoiceInputPlugin } from "./editor-voice-input-plugin";

/** Two editors that share the real capture Service, as in the product. */
function setup() {
  const tracks: { stop: ReturnType<typeof vi.fn> }[] = [];
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: async () => {
        const track = { stop: vi.fn() };
        tracks.push(track);
        return { getTracks: () => [track] };
      },
    },
  });
  vi.stubGlobal(
    "MediaRecorder",
    class extends EventTarget {
      state = "inactive";
      mimeType = "audio/webm";
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        queueMicrotask(() => this.dispatchEvent(new Event("stop")));
      }
    },
  );
  vi.stubGlobal(
    "AudioContext",
    class {
      createAnalyser = () => ({
        frequencyBinCount: 1,
        getByteFrequencyData: () => undefined,
      });
      createMediaStreamSource = () => ({ connect: () => undefined });
      close = async () => undefined;
    },
  );
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });

  const voiceCaptureService = new VoiceCaptureService();
  const answer = Promise.withResolvers<{ transcript: string; text: string }>();
  const processVoiceInput = vi.fn(() => answer.promise);
  const reports: { options: { context: string } }[] = [];
  const createEditor = (inputs: Partial<EditorVoiceInputLogicProps> = {}) => {
    const plugin = new EditorVoiceInputPlugin({
      globalReader: { handleAIProviderConnectionRequiredError: () => false },
      bgModules: {
        errorHandling: {
          events: { emitDetached: (report: never) => reports.push(report) },
        },
      },
      initialInputs: {
        modelSelection: { kind: "auto" },
        onTranscription: () => undefined,
        browserFile: {
          readBlobAsDataUrl: () => Effect.succeed("data:audio/webm;base64,"),
        },
        mediaTranscription: { processVoiceInput },
        voiceCaptureService,
        ...inputs,
      },
    } as unknown as ConstructorParameters<typeof EditorVoiceInputPlugin>[0]);
    onTestFinished(() => plugin.cleanup());
    return plugin;
  };
  return { createEditor, tracks, answer, processVoiceInput, reports };
}

it("releases the microphone when the recording ends, not when the transcription ends", async () => {
  const { createEditor, tracks, answer, processVoiceInput } = setup();
  const first = createEditor();
  const second = createEditor();
  await first.startRecording();
  const processing = first.stopRecording("stop");
  await vi.waitFor(() => expect(processVoiceInput).toHaveBeenCalledOnce());

  expect(tracks[0].stop).toHaveBeenCalledOnce();
  expect(first.state.processingStage).toBe("transcribing");

  await second.startRecording();
  expect(second.state).toMatchObject({ isRecording: true, error: null });

  answer.resolve({ transcript: "", text: "" });
  await processing;
  expect(first.state.processingStage).toBeNull();
  expect(second.state.isRecording).toBe(true);
  expect(tracks[1].stop).not.toHaveBeenCalled();
});

it("shows and reports one failure when the owner of the text throws", async () => {
  const { createEditor, tracks, answer, reports } = setup();
  const failure = new Error("The editor is gone.");
  const editor = createEditor({
    onTranscription: () => {
      throw failure;
    },
  });
  await editor.startRecording();
  const processing = editor.stopRecording("stop");
  answer.resolve({ transcript: "", text: "" });
  await processing;

  expect(editor.state).toMatchObject({
    error: failure.message,
    isExpanded: true,
    processingStage: null,
  });
  expect(reports.map(({ options }) => options.context)).toEqual([
    "voice-input:process-recording",
  ]);
  expect(tracks[0].stop).toHaveBeenCalledOnce();
});

it("reports a failed transcription after the editor closes", async () => {
  const { createEditor, answer, processVoiceInput, reports } = setup();
  const editor = createEditor();
  await editor.startRecording();
  const processing = editor.stopRecording("stop");
  await vi.waitFor(() => expect(processVoiceInput).toHaveBeenCalledOnce());
  await editor.cleanup();
  answer.reject(new Error("Transcription failed."));
  await processing;

  expect(reports.map(({ options }) => options.context)).toEqual([
    "voice-input:process-recording",
  ]);
});
