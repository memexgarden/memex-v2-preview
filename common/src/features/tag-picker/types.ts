import type { TagEntity } from "@app/common/features/page-interactions/types";
import { DBDocument } from "@app/common/features/core/database/types";

export type FolderMemberType = "folder" | "tag" | "view";

export interface FolderMember {
  id: TagFolder["id"] | TagEntity["id"] | string;
  type: FolderMemberType;
  position: number;
}

export interface TagFolder extends DBDocument {
  parent_id: string;
  name: string;
  members: FolderMember[];
}

export interface SearchUserTagsParams {
  query?: string;
  limit?: number;
  offset?: number;
  includeHidden?: boolean;
}

export interface SearchUserTagsResult {
  tags: TagEntity[];
  hasMore: boolean;
}
