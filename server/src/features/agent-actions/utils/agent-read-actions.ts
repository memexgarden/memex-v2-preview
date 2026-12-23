import type { MemexActionId } from "@app/common/features/agent-actions/types";

// The catalog effect describes an action to agents. Opt in here only when no
// step of the action saves data. library.get_content is out because it saves by
// default.
const AGENT_READ_ACTION_IDS: ReadonlySet<string> = new Set<MemexActionId>([
  "agent.threads.get",
  "agent.threads.list",
  "agent.threads.list_references",
  "notes.list_for_content",
  "library.get_entities",
  "library.get_html",
  "library.get_pdf_document",
  "library.get_saved_content_by_url",
  "library.get_transcript",
  "library.inspect_contents",
  "library.list_content_tags",
  "library.multi_search",
  "library.search",
  "library.search_pdf",
  "profile.get",
  "settings.get",
  "sharing.list_links",
  "tags.search",
  "views.get",
  "views.list",
  "x.credentials.status",
]);

/** True when a caller that disconnects may release the action. */
export function isAgentReadAction(actionId: string): boolean {
  return AGENT_READ_ACTION_IDS.has(actionId);
}
