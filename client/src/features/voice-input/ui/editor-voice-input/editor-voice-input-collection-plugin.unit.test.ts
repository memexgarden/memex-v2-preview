import { afterEach, describe, expect, it, vi } from "vitest";
import { EditorVoiceInputCollectionPlugin } from "./editor-voice-input-collection-plugin";
import type { EditorVoiceInputLogicProps } from "../../types";
import { EditorVoiceInputPlugin } from "./editor-voice-input-plugin";

let collection: EditorVoiceInputCollectionPlugin | undefined;
afterEach(async () => {
  await collection?.cleanup();
  collection = undefined;
});

function setup() {
  const recordings: { signal: AbortSignal; released: boolean }[] = [];
  const inputs = (disabled = false) =>
    ({
      modelSelection: { kind: "auto" },
      disabled,
      voiceCaptureService: {
        hasMicrophoneAccess: () => true,
        hasRecordingSupport: () => true,
        start: async ({ signal }: { signal: AbortSignal }) => {
          recordings.push({ signal, released: false });
        },
        release: () => {
          recordings.at(-1)!.released = true;
        },
      },
    }) as unknown as EditorVoiceInputLogicProps;
  collection = new EditorVoiceInputCollectionPlugin({
    createVoiceInput: (initialInputs) =>
      new EditorVoiceInputPlugin({
        initialInputs,
      } as ConstructorParameters<typeof EditorVoiceInputPlugin>[0]),
  });
  return { collection, inputs, recordings };
}

describe("voice inputs of the chat composers", () => {
  it("keeps one voice input for each editor and gives it new inputs", async () => {
    const { collection, inputs } = setup();
    await collection.initialize();
    const first = collection.get("editor-1", inputs());

    collection.updateComposerInputs("editor-1", inputs(true));

    expect(collection.get("editor-1", inputs())).toBe(first);
    expect(collection.get("editor-2", inputs())).not.toBe(first);
    expect(first.state.isDisabled).toBe(true);
  });

  it("releases each recording on cancel", async () => {
    const { collection, inputs, recordings } = setup();
    await collection.initialize();
    const voiceInput = collection.get("editor-1", inputs());
    await voiceInput.startRecording();
    expect(voiceInput.state.isRecording).toBe(true);

    collection.cancelRecordings();

    await vi.waitFor(() => expect(recordings[0]?.released).toBe(true));
    expect(voiceInput.state.isRecording).toBe(false);
  });

  it("stops the voice inputs on cleanup and creates new ones after a restart", async () => {
    const { collection, inputs, recordings } = setup();
    const closed = collection.get("editor-1", inputs());
    await collection.initialize();
    await closed.startRecording();

    await collection.cleanup();
    expect(recordings[0]?.released).toBe(true);

    await collection.initialize();
    const reopened = collection.get("editor-1", inputs());
    expect(reopened).not.toBe(closed);
    collection.updateComposerInputs("editor-1", inputs());
    await reopened.startRecording();
    expect(reopened.state.isRecording).toBe(true);
  });
});
