import type { AgentChatViewProps } from "@/features/ai-chat/ui/agent-chat-view-props";
import { AgentChatView } from "@/features/ai-chat/ui";
import { createEditorVoiceInputs } from "./create-editor-voice-inputs";
import { buildReferenceRuntime } from "@/features/editor/utils/reference-utils";

export const AppAgentChatView = (props: AgentChatViewProps) => (
  <AgentChatView
    {...props}
    buildReferenceRuntime={buildReferenceRuntime}
    createVoiceInputs={createEditorVoiceInputs}
  />
);
