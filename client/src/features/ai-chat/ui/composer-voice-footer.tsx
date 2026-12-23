import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { EditorVoiceInputFooter } from "@/features/core/live/ui/ui-capabilities";
import type { EditorVoiceInputPluginInterface } from "@/features/voice-input/types";

/**
 * The recording footer of a chat composer. It observes the voice input
 * itself, so the duration and waveform that change while recording render
 * only this footer, not the whole composer.
 */
export const AIChatComposerVoiceFooter = (props: {
  voiceInputLogic: EditorVoiceInputPluginInterface;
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
