import type { CreateEditorVoiceInputs } from "@/features/voice-input/types";
import { EditorVoiceInputCollectionPlugin } from "@/features/voice-input/ui/editor-voice-input/editor-voice-input-collection-plugin";
import { EditorVoiceInputPlugin } from "@/features/voice-input/ui/editor-voice-input/logic";

/** The voice inputs of the chat composers. */
export const createEditorVoiceInputs: CreateEditorVoiceInputs = (deps) =>
  new EditorVoiceInputCollectionPlugin({
    createVoiceInput: (initialInputs) =>
      new EditorVoiceInputPlugin({ ...deps, initialInputs }),
  });
