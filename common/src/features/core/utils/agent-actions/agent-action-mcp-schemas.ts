import { z } from "zod";
import {
  PERSISTED_CONTENT_ENTITY_TYPES,
  PERSISTED_CONTENT_ENTITY_TYPES_DOC,
} from "../../../page-interactions/types";
import type { MemexMcpGatewayDefinition } from "@app/common/features/agent-actions/types";

const SEARCH_CONTENT_TYPES_DESCRIPTION = `Restrict results to one or more exact content_entity.type values. Available values: ${PERSISTED_CONTENT_ENTITY_TYPES_DOC}.`;

const MCP_DISCOVER_ACTIONS_INPUT_SCHEMA = {
  request: z
    .string()
    .describe(
      "The user's request or intended Memex operation. Include URLs relevant to that request verbatim. Discover saving actions only when the user asks to save content.",
    ),
  maxActions: z
    .number()
    .int()
    .min(1)
    .optional()
    .default(6)
    .describe("Requested maximum action cards. The gateway returns at most 8."),
};

const MCP_EXECUTE_ACTION_INPUT_SCHEMA = {
  actionId: z.string().describe("Stable action ID from discover_actions."),
  input: z
    .record(z.unknown())
    .default({})
    .describe("The selected action input object."),
};

export const MCP_SEARCH_CONTENT_INPUT_SCHEMA = {
  responseMode: z
    .enum(["full", "compact", "lightweight"])
    .optional()
    .describe(
      "Response shape. lightweight returns discovery cards with semantic context only; compact is the LLM-ready default; full returns the rich raw payload. responseMode takes precedence over raw.",
    ),
  query: z
    .string()
    .optional()
    .describe(
      "The search query. Can include tags using #tagname. Hybrid and semantic search automatically resolve specific names to known entities and retrieve relevant passages within their associated content. Keep names, model numbers, and versions in the query. Broad concepts remain semantic terms; automatic entity matches do not restrict all results.",
    ),
  rewriteQuery: z
    .boolean()
    .optional()
    .describe("Whether to rewrite query before embedding generation."),
  forceFullQueryProcessing: z
    .boolean()
    .optional()
    .describe(
      "Force full query processing (tag rewrite + embedding) even for short queries.",
    ),
  includeFields: z
    .array(z.string())
    .optional()
    .describe(
      "Optional allow-list of result fields to return. Omit to use default projection.",
    ),
  excludeFields: z
    .array(z.string())
    .optional()
    .describe("Optional field blacklist for result entities."),
  tagName: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      'Filter by one exact tag name. Spaces are preserved, so use this for names such as "Launch Platforms".',
    ),
  tagId: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe("Filter by one exact tag ID."),
  tag: z
    .string()
    .optional()
    .describe(
      "Legacy multi-tag filter using space- or comma-separated tag names. Use tagName for one exact name containing spaces.",
    ),
  tag_ids: z
    .array(z.string())
    .optional()
    .describe("Filter by explicit tag IDs."),
  tagMatchStrategy: z
    .enum(["AND", "OR"])
    .optional()
    .default("AND")
    .describe("Match strategy when multiple tags are supplied."),
  dateFrom: z
    .string()
    .optional()
    .describe("Filter by creation date from (inclusive)."),
  dateTo: z
    .string()
    .optional()
    .describe("Filter by creation date to (inclusive)."),
  timeRange: z
    .object({
      start: z.number().optional(),
      end: z.number().optional(),
    })
    .optional()
    .describe("Optional explicit timestamp range in milliseconds."),
  dateBasis: z
    .enum(["saved", "published"])
    .optional()
    .describe(
      "Choose whether date filters apply to the Memex save date or the source publication date. Defaults to saved.",
    ),
  contentTypes: z
    .array(z.enum(PERSISTED_CONTENT_ENTITY_TYPES))
    .optional()
    .describe(SEARCH_CONTENT_TYPES_DESCRIPTION),
  contentEntityIds: z
    .array(z.string())
    .optional()
    .describe(
      "Restrict results to these exact saved content entity IDs. Useful for deterministic test setup and narrowing a known result set.",
    ),
  namedEntityIds: z
    .array(z.string())
    .optional()
    .describe(
      "Explicitly restrict results to content linked to these known named entity IDs. Use only IDs already obtained from Memex. Names written in query are resolved automatically for retrieval and ranking; they do not require this restrictive filter.",
    ),
  mediaIntent: z
    .object({
      twitterHasVideo: z.boolean().optional(),
      twitterHasImage: z.boolean().optional(),
    })
    .optional()
    .describe(
      "Optional media filters for X/Twitter results. Set one or both flags to require that media kind.",
    ),
  viewIds: z
    .array(z.string())
    .optional()
    .describe(
      "Restrict search results to one or more saved view IDs. Use raw=false or omit raw for LLM-ready output, and raw=true for the full response.",
    ),
  sortBy: z
    .enum(["date-asc", "date-desc"])
    .optional()
    .describe("Sorting strategy for the results."),
  offset: z.number().optional().default(0),
  limit: z
    .number()
    .optional()
    .describe(
      "Result page size. Defaults to 15 for normal queries and 30 for memory-style queries.",
    ),
  relevanceThreshold: z
    .number()
    .optional()
    .describe("Semantic relevance threshold for hybrid search."),
  searchMode: z
    .enum(["hybrid", "lexical"])
    .optional()
    .default("hybrid")
    .describe(
      "Search mode. hybrid uses semantic/server-prepped search; lexical uses exact lexical evidence without embeddings or rerank.",
    ),
  enableRerank: z
    .boolean()
    .optional()
    .describe(
      "Enable or disable LLM reranking with the original query. Defaults to on for compact raw=false output, and off for raw=true.",
    ),
  raw: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      "Return the full rich search payload when true. Defaults to false for compact LLM-ready output.",
    ),
  rerankWindow: z
    .number()
    .optional()
    .describe(
      "Maximum current-page rerank window. Defaults to 15 for normal queries and 30 for memory-style queries. Capped at 30.",
    ),
  includeTags: z
    .boolean()
    .optional()
    .default(false)
    .describe("Also include related tags in the reference payload."),
  includeNotes: z
    .union([
      z.boolean(),
      z.object({
        personal: z.boolean().optional(),
        social: z.boolean().optional(),
      }),
    ])
    .optional()
    .default(false)
    .describe(
      "Also include related notes and each note's references. true maps to personal notes; use { personal, social } to request personal and shared-with-me notes.",
    ),
};

export const MCP_SAVE_CONTENT_BY_URL_INPUT_SCHEMA = {
  url: z.string().describe("The URL to save."),
  tags: z
    .array(z.string())
    .optional()
    .describe(
      "Optional tag names to attach. Exact match; missing tags are created.",
    ),
  title: z.string().optional().describe("Optional title override."),
  description: z
    .string()
    .optional()
    .describe("Optional description for web/image saves."),
  html: z.string().optional().describe("Optional HTML payload for web saves."),
  includeHtml: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      "Whether to include HTML in the save response. Defaults to false.",
    ),
};

export const MCP_ENSURE_TAG_ON_CONTENTS_INPUT_SCHEMA = {
  contentIds: z
    .array(z.string())
    .min(1)
    .describe(
      "Saved content entity IDs to tag. Use content IDs from the library.search action in read_action.",
    ),
  tagName: z
    .string()
    .describe(
      "The literal ordinary flat-tag name to ensure is attached. Missing ordinary tags are created. This does not create folders, nesting, or parent/child relationships; slash characters remain part of the literal name.",
    ),
};

export const MCP_CREATE_SHARING_LINK_INPUT_SCHEMA = {
  contentId: z
    .string()
    .describe(
      "The saved content entity ID to share. Use a content ID from library.search in read_action or library.save_url in write_action.",
    ),
  access: z
    .enum(["view", "collaborate"])
    .optional()
    .default("view")
    .describe(
      "Sharing access for the link. view is read-only; collaborate allows contribution/collaboration.",
    ),
};

export const MCP_LIST_SHARING_LINKS_INPUT_SCHEMA = {
  contentId: z
    .string()
    .optional()
    .describe("Optional saved content entity ID to filter by."),
  contentType: z
    .enum(PERSISTED_CONTENT_ENTITY_TYPES)
    .optional()
    .describe(SEARCH_CONTENT_TYPES_DESCRIPTION),
  access: z
    .enum(["view", "collaborate"])
    .optional()
    .describe(
      "Optional sharing access filter. view lists read-only links; collaborate lists collaborative links.",
    ),
};

const MCP_EXECUTE_ACTION_JSON_SCHEMA = {
  type: "object",
  properties: {
    actionId: {
      type: "string",
      description: "Stable canonical action ID returned by discover_actions.",
    },
    input: { type: "object", additionalProperties: true },
  },
  required: ["actionId"],
  additionalProperties: false,
};

export const MEMEX_MCP_GATEWAY_CATALOG: readonly MemexMcpGatewayDefinition[] = [
  {
    id: "discover_actions",
    name: "discover_actions",
    title: "Discover Memex actions",
    description:
      "Find available Memex library and product actions relevant to a requested outcome. Returns action IDs, input descriptions, required scopes, and the read_action or write_action tool for each action. Discovery does not execute actions or save content.",
    annotations: { readOnlyHint: true, destructiveHint: false },
    inputSchema: MCP_DISCOVER_ACTIONS_INPUT_SCHEMA,
    jsonSchema: {
      type: "object",
      properties: {
        request: {
          type: "string",
          description: "The user request or intended outcome.",
        },
        maxActions: {
          type: "integer",
          minimum: 1,
          maximum: 8,
        },
      },
      required: ["request"],
      additionalProperties: false,
    },
    order: 0,
  },
  {
    id: "read_action",
    name: "read_action",
    title: "Read Memex data",
    description:
      "Execute a read-only Memex action by actionId with its documented input object. Retrieves library content or account information without modifying stored data. Action IDs and inputs are described by discover_actions.",
    annotations: { readOnlyHint: true, destructiveHint: false },
    inputSchema: MCP_EXECUTE_ACTION_INPUT_SCHEMA,
    jsonSchema: MCP_EXECUTE_ACTION_JSON_SCHEMA,
    order: 1,
  },
  {
    id: "write_action",
    name: "write_action",
    title: "Change Memex data",
    description:
      "Execute a Memex action that creates, modifies, deletes, shares, or processes data by actionId with its documented input object. Can change stored data or trigger external processing. Action IDs and inputs are described by discover_actions. An agent run cannot execute an action marked approval: required; tell the user to do it in Memex.",
    annotations: { readOnlyHint: false, destructiveHint: true },
    inputSchema: MCP_EXECUTE_ACTION_INPUT_SCHEMA,
    jsonSchema: MCP_EXECUTE_ACTION_JSON_SCHEMA,
    order: 2,
  },
];
