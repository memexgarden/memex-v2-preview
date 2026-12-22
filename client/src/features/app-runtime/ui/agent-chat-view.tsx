import type { AgentChatViewProps } from "@/features/agent-chat/ui/agent-chat-view-props";
import { AgentChatView } from "@/features/agent-chat/ui";
import { buildReferenceRuntime } from "@/features/editor/reference-utils";

export const AppAgentChatView = (props: AgentChatViewProps) => (
  <AgentChatView {...props} buildReferenceRuntime={buildReferenceRuntime} />
);
