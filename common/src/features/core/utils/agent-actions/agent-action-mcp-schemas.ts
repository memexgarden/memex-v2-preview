import { z } from "zod";
import {
  PERSISTED_CONTENT_ENTITY_TYPES,
  PERSISTED_CONTENT_ENTITY_TYPES_DOC,
} from "../../../page-interactions/types";

const SEARCH_CONTENT_TYPES_DESCRIPTION = `Restrict results to one or more exact content_entity.type values. Available values: ${PERSISTED_CONTENT_ENTITY_TYPES_DOC}.`;

export const MCP_MULTI_SEARCH_INPUT_SCHEMA = {
  queries: z
    .array(
      z.union([
        z.string().trim().min(1),
        z.object({ query: z.string().trim().min(1) }).passthrough(),
      ]),
    )
    .min(2)
    .max(6)
    .describe(
      "Two to six distinct queries: a string, or an object with query and library.search filters.",
    ),
  iterationReason: z
    .string()
    .trim()
    .min(1)
    .describe("Why this round of searches is needed."),
  priorAssessment: z
    .string()
    .optional()
    .describe("What earlier rounds found and still miss."),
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
      "Saved content entity IDs to tag. Use content IDs from library.search.",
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
      "The saved content entity ID to share. Use a content ID from library.search or library.save_url.",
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
