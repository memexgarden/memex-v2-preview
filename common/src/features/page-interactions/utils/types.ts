import type { CommonJson } from "@app/common/features/core/database/database-client-types";
import type {
  SpecialTagType,
  TagType,
} from "@app/common/features/content-tags/types";

export type CompactTagEntity = {
  id: string;
  name: string;
  user_id?: string;
  special_type?: SpecialTagType;
  tag_type?: TagType;
  hidden?: true;
  external_id?: string;
  avatar_path?: string;
};

/**
 * Row type returned by the hybrid_search_v2 RPC function.
 * Returns JSONB payload (ContentEntity shape) plus fts_score and vector_score.
 */
export interface HybridSearchRow {
  payload: CommonJson;
  fts_score: number;
  vector_score: number;
  matched_source_content_id: string | null;
  matched_source_content_matches?: CommonJson | null;
  reference_relationships?: CommonJson | null;
  referenced_entity_payloads?: CommonJson | null;
}

export interface HtmlChunk {
  elementType:
    | "paragraph"
    | "header1"
    | "header2"
    | "header3"
    | "header4"
    | "header5"
    | "header6"
    | "list"
    | "blockquote"
    | "code"
    | "table";
  text: string;
  anchorText?: string;
  headingPath?: string[];
  sourceElementTypes?: HtmlChunk["elementType"][];
}
