export { agentRuntimeServiceAuth } from "../core/handlers/agent-runtime-service-auth";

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
