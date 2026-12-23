import { DEFAULT_NOTES_EDITOR_ID } from "@/features/notes-list/types";
import { DEFAULT_AGENT_CHAT_EDITOR_ID } from "@/features/core/ui/components/shared-composer/types";
import {
  type EditorCommandRequest,
  isAgentChatEditorCommandTarget,
} from "./editor-command-types";

type DashboardEditorLookup = {
  state: {
    activeEditorId?: string;
    lastActiveEditorId?: string;
  };
  getEditor: (editorId: string) => unknown;
};

function getLastActiveDashboardEditorId(
  editorLookup: DashboardEditorLookup,
): string | null {
  const rememberedEditorId = editorLookup.state.lastActiveEditorId;
  if (rememberedEditorId && editorLookup.getEditor(rememberedEditorId)) {
    return rememberedEditorId;
  }

  const activeEditorId = editorLookup.state.activeEditorId;
  if (activeEditorId && editorLookup.getEditor(activeEditorId)) {
    return activeEditorId;
  }

  return null;
}

function getLastActiveDashboardEditorIdForPrefix(
  editorLookup: DashboardEditorLookup,
  prefix: string,
): string | null {
  const rememberedEditorId = editorLookup.state.lastActiveEditorId;
  if (
    rememberedEditorId?.startsWith(prefix) &&
    editorLookup.getEditor(rememberedEditorId)
  ) {
    return rememberedEditorId;
  }

  const activeEditorId = editorLookup.state.activeEditorId;
  if (
    activeEditorId?.startsWith(prefix) &&
    editorLookup.getEditor(activeEditorId)
  ) {
    return activeEditorId;
  }

  return null;
}

export function resolveDashboardEditorCommandEditorId(
  editorLookup: DashboardEditorLookup,
  request: EditorCommandRequest,
): string | null {
  if (request.editorId) {
    return request.editorId;
  }

  if (request.target === "editor") {
    if (request.routing === "last-active-editor") {
      return getLastActiveDashboardEditorId(editorLookup);
    }
    return null;
  }

  if (isAgentChatEditorCommandTarget(request.target)) {
    if (request.routing === "last-active-editor") {
      return (
        getLastActiveDashboardEditorIdForPrefix(editorLookup, "agent-chat-") ??
        DEFAULT_AGENT_CHAT_EDITOR_ID
      );
    }
    return DEFAULT_AGENT_CHAT_EDITOR_ID;
  }

  if (request.routing === "last-active-editor") {
    return (
      getLastActiveDashboardEditorIdForPrefix(editorLookup, "notes-list-") ??
      DEFAULT_NOTES_EDITOR_ID
    );
  }

  return DEFAULT_NOTES_EDITOR_ID;
}
