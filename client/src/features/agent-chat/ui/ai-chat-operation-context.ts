import type { AgentChatState } from "../utils/agent-chat-state";
import type { ActiveChatStreamSession } from "./chat-stream-lifecycle";
import type {
  AIChatLogicIdentityDependencies,
  AIChatLogicProps,
  AIChatState,
} from "./ai-chat-logic-types";

/**
 * Fields of the AI chat Logic that its operation functions read and change.
 * The Logic owns the object.
 */
export interface AIChatLogicFields {
  latestStreamRequestId: number;
  activeStreamSession: ActiveChatStreamSession | null;
  stoppingStreamSession: ActiveChatStreamSession | null;
  activeProviderExecutionId: string | undefined;
}

/**
 * What the AI chat Logic gives to its operation functions. Each operation
 * module types its context as the members that it uses.
 */
export interface AIChatOperationContext {
  deps: AIChatLogicIdentityDependencies;
  fields: AIChatLogicFields;
  getState: () => Readonly<AIChatState>;
  setState: (updates: Partial<AIChatState>) => void;
  getInputs: () => AIChatLogicProps;
  getSignal: () => AbortSignal;
  syncAgentActivityClock: (
    agentChat: AgentChatState,
    isStreaming?: boolean,
  ) => void;
}
