export type {
  RenderUnifiedSurface,
  UnifiedAskSearchSurfaceFrameProps,
} from "./ui/unified-ask-search-surface-frame";

export const DEFAULT_AGENT_CHAT_EDITOR_NAMESPACE = "agent-chat";
export const DEFAULT_AGENT_CHAT_EDITOR_ID = "agent-chat-1";

export const DEFAULT_AI_CHAT_EDITOR_NAMESPACE =
  DEFAULT_AGENT_CHAT_EDITOR_NAMESPACE;
export const DEFAULT_AI_CHAT_EDITOR_ID = DEFAULT_AGENT_CHAT_EDITOR_ID;

export const CHAT_FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "Inter Variable", "Segoe UI", system-ui, sans-serif';

export const CHAT_TYPOGRAPHY_STYLE = {
  fontFamily: CHAT_FONT_FAMILY,
  "--font-composer": CHAT_FONT_FAMILY,
};

export function getAgentChatEditorId(params: {
  id: string;
  namespace?: string;
}): string {
  return `${params.namespace ?? DEFAULT_AGENT_CHAT_EDITOR_NAMESPACE}-${params.id}`;
}

export const getAiChatEditorId = getAgentChatEditorId;
