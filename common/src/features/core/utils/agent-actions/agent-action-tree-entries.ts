import type { MemexActionId } from "@app/common/features/agent-actions/types";
import {
  SHARING_VIEWS_FEATURE_FLAG_ID,
  type FeatureFlagId,
} from "../../../feature-flags/types";

/** An action path without its last segment. */
export type MemexActionSectionId =
  | "library"
  | "notes"
  | "tags"
  | "views"
  | "sharing"
  | "billing"
  | "settings"
  | "profile"
  | "account"
  | "x.credentials"
  | "agent.threads"
  | "agent"
  | "dashboard";

interface MemexActionSection {
  description: string;
  /** Hides the section from external MCP clients unless the user has this flag. */
  featureFlagId?: FeatureFlagId;
}

export const MEMEX_ACTION_SECTIONS: Readonly<
  Record<MemexActionSectionId, MemexActionSection>
> = {
  library: {
    description:
      "Search, read and save the user's web pages, posts, videos and PDFs.",
  },
  notes: { description: "Notes and highlights on saved items." },
  tags: { description: "Find, edit and attach tags." },
  views: { description: "Saved searches with filters." },
  sharing: {
    description: "Share saved items and views, or join a shared view.",
    featureFlagId: SHARING_VIEWS_FEATURE_FLAG_ID,
  },
  billing: { description: "Buy credits." },
  settings: { description: "Memex preferences." },
  profile: { description: "The user's public profile." },
  account: { description: "The account API key." },
  "x.credentials": { description: "The user's own X developer keys." },
  "agent.threads": { description: "Earlier Memex AI chats." },
  agent: { description: "The current agent run." },
  dashboard: { description: "Show things in the open Memex dashboard." },
};

/**
 * Input fields and their types. A name that ends in "?" is optional. The types
 * string, number, boolean and string[] are checked; any other text only
 * documents the field.
 */
export type MemexActionInputFields = Readonly<Record<string, string>>;

interface MemexActionTreeEntry {
  /**
   * Whether MCP clients other than the in-app agent can list and run the
   * action. Set it to true only for actions that Memex offers to them.
   */
  external: boolean;
  /** Tells an agent when to choose the action. */
  use: string;
  input: MemexActionInputFields;
}

const CONTENT_ID: MemexActionInputFields = { contentId: "string" };
const CONTENT_IDS: MemexActionInputFields = { contentIds: "string[]" };
const THREAD_ID: MemexActionInputFields = { threadId: "string" };

/** How each catalog action appears in the read and write tools. */
export const MEMEX_ACTION_TREE_ENTRIES: Readonly<
  Record<MemexActionId, MemexActionTreeEntry>
> = {
  "library.search": {
    external: true,
    use: "Use for one specific query.",
    input: {
      "query?": "string",
      "tagName?": "string",
      "contentTypes?": "string[]",
      "viewIds?": "string[]",
      "dateFrom?": "string",
      "dateTo?": "string",
      "limit?": "number",
    },
  },
  "library.multi_search": {
    external: true,
    use: "Use if a broad question needs several queries.",
    input: {
      queries: "2-6 of string | { query, ...library.search filters }",
      iterationReason: "string",
      "priorAssessment?": "string",
    },
  },
  "library.inspect_contents": {
    external: true,
    use: "Use if you need the full text of search results. Cite their URLs.",
    input: CONTENT_IDS,
  },
  "library.get_saved_content_by_url": {
    external: true,
    use: "Use first if the URL may already be saved.",
    input: { url: "string" },
  },
  "library.search_pdf": {
    external: true,
    use: "Use if the answer is inside saved PDFs.",
    input: {
      ...CONTENT_IDS,
      query: "string",
      "limitPerContent?": "number",
      "snippetLength?": "number",
    },
  },
  "library.get_transcript": {
    external: true,
    use: "Use if you need the transcript of a saved video or audio item.",
    input: CONTENT_ID,
  },
  "library.get_html": {
    external: true,
    use: "Use if you need the text of a saved page.",
    input: CONTENT_ID,
  },
  "library.get_pdf_document": {
    external: true,
    use: "Use if you need the text of a saved PDF.",
    input: CONTENT_ID,
  },
  "library.list_content_tags": {
    external: true,
    use: "Use if you need the tags of a saved item.",
    input: CONTENT_ID,
  },
  "library.get_entities": {
    external: false,
    use: "Legacy read by content ID. Prefer library.inspect_contents.",
    input: CONTENT_IDS,
  },
  "library.save_url": {
    external: true,
    use: "Use if the user wants a URL saved. This adds it to their library.",
    input: { url: "string", "tags?": "string[]", "title?": "string" },
  },
  "library.get_content": {
    external: true,
    use: 'Use if you need a social post or video without saving it (mode "fetch"). It costs credits.',
    input: { url: "string", "mode?": '"fetch" | "save" (default)' },
  },
  "library.save_entity": {
    external: true,
    use: "Use if you need to save content that has no URL.",
    input: {
      data: "content entity",
      "waitForFetch?": "boolean",
      "waitForEnrichment?": "boolean",
      "waitForIndexing?": "boolean",
    },
  },
  "library.hydrate_references": {
    external: false,
    use: "Use if attached references must be resolved to saved items.",
    input: { references: "{ kind, contentId | url | entity }[]" },
  },
  "notes.list_for_content": {
    external: true,
    use: "Use if you need the notes on a saved item.",
    input: CONTENT_ID,
  },
  "notes.create": {
    external: true,
    use: "Use if you need to add a note or highlight.",
    input: {
      "contentId?": "string",
      "url?": "string",
      "textRange?": "{ quote }",
      "timeRange?": "{ startTime, endTime }",
      "text?": "string",
      "private?": "boolean",
    },
  },
  "tags.search": {
    external: true,
    use: "Use if you need the existing tags.",
    input: { "query?": "string", "limit?": "number" },
  },
  "tags.create": {
    external: true,
    use: "Use if you need a new tag.",
    input: { name: "string" },
  },
  "tags.update": {
    external: true,
    use: "Use if you need to edit a tag.",
    input: { tagId: "string", "name?": "string" },
  },
  "tags.delete": {
    external: true,
    use: "Use if you need to delete a tag.",
    input: { tagId: "string" },
  },
  "tags.ensure_on_contents": {
    external: true,
    use: "Use if you need to add a tag to saved items.",
    input: { ...CONTENT_IDS, tagName: "string" },
  },
  "tags.remove_from_contents": {
    external: true,
    use: "Use if you need to remove a tag from saved items.",
    input: { ...CONTENT_IDS, "tagId?": "string", "tagName?": "string" },
  },
  "tags.ensure_in_folder": {
    external: true,
    use: "Use if you need to move a tag into a folder.",
    input: { tagName: "string", folderName: "string" },
  },
  "views.list": {
    external: true,
    use: "Use if you need the saved views.",
    input: {},
  },
  "views.get": {
    external: true,
    use: "Use if you need the details of one view.",
    input: { "viewId?": "string", "token?": "string" },
  },
  "views.create": {
    external: true,
    use: "Use if you need a new view.",
    input: {
      title: "string",
      scope: "{ version: 1, expression }",
      "description?": "string",
      "aiFilters?": "{ id, prompt }[]",
    },
  },
  "views.update": {
    external: true,
    use: "Use if you need to edit a view.",
    input: {
      viewId: "string",
      "title?": "string",
      "scope?": "{ version: 1, expression }",
      "description?": "string",
      "aiFilters?": "{ id, prompt }[]",
    },
  },
  "views.delete": {
    external: true,
    use: "Use if you need to delete a view.",
    input: { viewId: "string" },
  },
  "views.enqueue_auto_tag_backfill": {
    external: true,
    use: "Use if a view should apply its AI filters to existing items.",
    input: { viewId: "string" },
  },
  "sharing.list_links": {
    external: true,
    use: "Use if you need what is already shared.",
    input: {
      "contentId?": "string",
      "contentType?": "string",
      "access?": '"view" | "collaborate"',
    },
  },
  "sharing.create_link": {
    external: true,
    use: "Use if you need to share a saved item.",
    input: {
      ...CONTENT_ID,
      "access?": '"view" (default) | "collaborate"',
    },
  },
  "sharing.update_visited_link": {
    external: true,
    use: "Use if you need to rename a visited shared link.",
    input: { sharedResourceId: "string", "alias?": "string" },
  },
  "sharing.delete_visited_link": {
    external: true,
    use: "Use if you need to remove a visited shared link.",
    input: { sharedResourceId: "string" },
  },
  "sharing.share_view": {
    external: true,
    use: "Use if you need to share a view.",
    input: {
      viewId: "string",
      accessMode: '"public_link" | "public_link_contribute" | "granted"',
      "granteeEmails?": "string[]",
    },
  },
  "sharing.unshare_view": {
    external: true,
    use: "Use if you need to stop sharing a view.",
    input: { sharedResourceId: "string" },
  },
  "sharing.join_view": {
    external: true,
    use: "Use if the user wants to join a shared view.",
    input: { token: "string", role: '"viewer" | "writer"' },
  },
  "billing.checkout": {
    external: true,
    use: "Use to buy a credit pack, or to get a payment link for the user.",
    input: { planId: "string", "payment?": "{ provider, sharedPaymentToken }" },
  },
  "settings.get": {
    external: false,
    use: "Use if you need the user's preferences.",
    input: { "sections?": "string[]" },
  },
  "settings.update": {
    external: false,
    use: "Use if you need to change a preference.",
    input: { updates: "{ path, value }[]" },
  },
  "settings.update_blocklist": {
    external: false,
    use: "Use if you need to replace the site blocklist.",
    input: { patterns: "string[]" },
  },
  "profile.get": {
    external: false,
    use: "Use if you need the user's public profile.",
    input: {},
  },
  "profile.update": {
    external: false,
    use: "Use if you need to change the public profile.",
    input: {
      "displayName?": "string",
      "bio?": "string",
      "memexHandle?": "string",
      "socialLinks?": "{ website?, ... }",
    },
  },
  // Only a sign-in session may run it, over REST.
  "account.create_api_key": {
    external: false,
    use: "Use if a sign-in session needs the account API key.",
    input: {},
  },
  "x.credentials.status": {
    external: false,
    use: "Use if you need to know whether own X keys are set up.",
    input: {},
  },
  "x.credentials.prepare": {
    external: false,
    use: "Use before you save own X keys.",
    input: {},
  },
  "x.credentials.save": {
    external: false,
    use: "Use to save X keys that are already encrypted.",
    input: {
      setupToken: "string",
      encryptedCredentials: "{ publicKey, iv, ciphertext }",
    },
  },
  "agent.threads.list": {
    external: false,
    use: "Use if you need earlier AI chats.",
    input: {
      "query?": "string",
      "referenceContentEntityId?": "string",
      "viewIds?": "string[]",
      "limit?": "number",
      "cursor?": "string",
    },
  },
  "agent.threads.get": {
    external: false,
    use: "Use if you need the messages of one chat.",
    input: THREAD_ID,
  },
  "agent.threads.list_references": {
    external: false,
    use: "Use if you need the saved items that a chat refers to.",
    input: THREAD_ID,
  },
  "agent.threads.delete": {
    external: false,
    use: "Use if you need to delete a chat.",
    input: THREAD_ID,
  },
  "agent.request_input": {
    external: false,
    use: "Use if only the user can answer a question.",
    input: { question: "string", "reason?": "string" },
  },
  "dashboard.show_search": {
    external: false,
    use: "Use to show search results on the screen.",
    input: {
      "query?": "string",
      "tags?": "string[]",
      "contentTypes?": "string[]",
      "dateFrom?": "string",
      "dateTo?": "string",
      "limit?": "number",
    },
  },
  "dashboard.select_view": {
    external: false,
    use: "Use to show the results of one saved view.",
    input: { title: "string" },
  },
  "dashboard.open_views": {
    external: false,
    use: "Use to open Views.",
    input: {},
  },
  "dashboard.open_settings": {
    external: false,
    use: "Use to open Settings.",
    input: {},
  },
};

/** Shown in the tool descriptions, so that these need no listing call first. */
export const MEMEX_COMMON_ACTION_IDS: readonly MemexActionId[] = [
  "library.search",
  "library.inspect_contents",
  "library.get_saved_content_by_url",
  "library.save_url",
  "tags.ensure_on_contents",
  "notes.create",
];
