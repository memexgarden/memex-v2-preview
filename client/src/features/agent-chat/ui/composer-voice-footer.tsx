import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { EditorVoiceInputFooter } from "@/features/voice-input/ui/editor-voice-input";
import type { EditorVoiceInputPlugin } from "@/features/voice-input/ui/editor-voice-input/logic";

/**
 * The recording footer of a chat composer. It observes the voice input
 * itself, so the duration and waveform that change while recording render
 * only this footer, not the whole composer.
 */
export const AIChatComposerVoiceFooter = (props: {
  voiceInputLogic: EditorVoiceInputPlugin;
}) => {
  const voiceInput = useLogicState(props.voiceInputLogic);
  return (
    <EditorVoiceInputFooter
      logic={voiceInput}
      voiceInputLogic={props.voiceInputLogic}
      allowSend
    />
  );
};
