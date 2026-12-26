import type { Effect } from "effect";
import type {
  ExecuteMemexActionInput,
  ExecuteMemexActionOutput,
} from "@app/common/features/agent-actions/types";
import type {
  AgentSource,
  AgentSourceAnnotation,
} from "@app/common/features/page-interactions/handlers/types";
import type {
  ChatThreadEntity,
  ContentEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import type { FunctionHandlerDeps } from "../core/handlers/types";

/** The output of the action tags.ensure_on_contents. */
export interface EnsureTagOnContentsResult {
  operation: "ensure_flat_tag_membership";
  status: "completed";
  outcome:
    "created_and_attached" | "attached_existing_tag" | "already_satisfied";
  changed: boolean;
  contentIds: string[];
  tag: {
    id: string;
    name: string;
    created: boolean;
    kind: "ordinary_flat_tag";
  };
  membership: {
    newlyAttachedContentIds: string[];
    alreadyAttachedContentIds: string[];
  };
  verifiedPostcondition: {
    type: "flat_tag_attached_to_all";
    verified: boolean;
    hierarchyChanged: boolean;
  };
  verification: {
    tagAttached: boolean;
    tagIdsByContentId: Record<string, string[]>;
  };
  steps: string[];
}

export interface AgentThreadListOptions {
  query?: string;
  referenceContentEntityId?: string;
  viewIds?: string[];
  limit?: number;
  offset?: number;
}

export interface AgentActionsLogicInterface {
  execute(
    request: ExecuteMemexActionInput,
  ): Effect.Effect<ExecuteMemexActionOutput, unknown>;
}

/** The chat thread actions of the user of one request. */
export interface AgentRuntimeActionsLogicInterface {
  listThreads(
    options?: AgentThreadListOptions,
  ): Effect.Effect<ChatThreadEntity[], unknown>;
  getThread(threadId: string): Effect.Effect<ChatThreadEntity | null, unknown>;
  listThreadReferences(
    threadId: string,
  ): Effect.Effect<ContentEntity[], unknown>;
}

export type SavedContentByUrl =
  | { found: false; sources: []; annotations: [] }
  | {
      found: true;
      sources: [AgentSource];
      annotations: AgentSourceAnnotation[];
    };

export interface SavedContentByUrlLogicInterface {
  find(params: {
    url: string;
    userId: string;
  }): Effect.Effect<SavedContentByUrl, unknown>;
}

export type AgentTagOperations = {
  listAvailableTags: (
    input: Record<string, unknown>,
    deps: FunctionHandlerDeps,
  ) => Effect.Effect<{ tags: TagEntity[]; tagNames: string[] }, unknown>;
};
