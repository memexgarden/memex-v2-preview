// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from "vitest";
import {
  buildTestUser,
  setupGlobalUILogicTest,
} from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import { VoiceCaptureService } from "../../services/voice-capture-service";
import type { EditorVoiceInputLogicProps } from "../../types";
import { EditorVoiceInputPlugin } from "./editor-voice-input-plugin";

/**
 * Two editors that share the real capture Service and the real global state,
 * as in the product. The browser recorder and the server are doubles.
 */
async function setup() {
  const answer = Promise.withResolvers<{ transcript: string; text: string }>();
  const processVoiceInput = vi.fn(() => answer.promise);
  const { globalLogic, services, bgModules, capturedErrors } =
    await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remote: { mediaTranscription: { processVoiceInput } },
    });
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
  const createEditor = (inputs: Partial<EditorVoiceInputLogicProps> = {}) => {
    const plugin = new EditorVoiceInputPlugin({
      globalReader: globalLogic.reader,
      bgModules,
      initialInputs: {
        modelSelection: { kind: "auto" },
        onTranscription: () => undefined,
        browserFile: services.browserFile,
        mediaTranscription: bgModules.mediaTranscription,
        voiceCaptureService,
        ...inputs,
      },
    });
    onTestFinished(() => plugin.cleanup());
    return plugin;
  };
  const contexts = () => capturedErrors.map((event) => event.options?.context);
  return { createEditor, tracks, answer, processVoiceInput, contexts };
}

it("releases the microphone when the recording ends, not when the transcription ends", async () => {
  const { createEditor, tracks, answer, processVoiceInput } = await setup();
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
  const { createEditor, tracks, answer, contexts } = await setup();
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
  expect(contexts()).toEqual(["voice-input:process-recording"]);
  expect(tracks[0].stop).toHaveBeenCalledOnce();
});

it("reports a failed transcription after the editor closes", async () => {
  const { createEditor, answer, processVoiceInput, contexts } = await setup();
  const editor = createEditor();
  await editor.startRecording();
  const processing = editor.stopRecording("stop");
  await vi.waitFor(() => expect(processVoiceInput).toHaveBeenCalledOnce());
  await editor.cleanup();
  answer.reject(new Error("Transcription failed."));
  await processing;

  expect(contexts()).toEqual(["voice-input:process-recording"]);
});

it("keeps a new recording apart from a cancelled one that still transcribes", async () => {
  const { createEditor, tracks, answer, processVoiceInput, contexts } =
    await setup();
  const editor = createEditor();
  await editor.startRecording();
  const first = editor.stopRecording("stop");
  await vi.waitFor(() => expect(processVoiceInput).toHaveBeenCalledOnce());
  await editor.cancelRecording();

  await editor.startRecording();
  answer.reject(new Error("Transcription failed."));
  await first;
  expect(editor.state).toMatchObject({ isRecording: true, error: null });
  expect(tracks[1].stop).not.toHaveBeenCalled();
  expect(contexts()).toEqual(["voice-input:process-recording"]);
});

it("transcribes a new recording while a cancelled one still transcribes", async () => {
  const { createEditor, tracks, answer, processVoiceInput } = await setup();
  const editor = createEditor();
  await editor.startRecording();
  const first = editor.stopRecording("stop");
  await vi.waitFor(() => expect(processVoiceInput).toHaveBeenCalledOnce());
  await editor.cancelRecording();

  await editor.startRecording();
  const second = editor.stopRecording("stop");
  await vi.waitFor(() => expect(processVoiceInput).toHaveBeenCalledTimes(2));
  expect(tracks[1].stop).toHaveBeenCalledOnce();

  answer.resolve({ transcript: "", text: "" });
  await Promise.all([first, second]);
  expect(editor.state).toMatchObject({ processingStage: null, error: null });
});
