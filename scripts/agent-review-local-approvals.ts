import { MASTER_MARKER } from "./agent-review-constants.ts";
import { acceptances } from "./agent-review-followup.ts";
import { reviewComment } from "./agent-review-plan.ts";
import { permitsApproval } from "./agent-review-rules.ts";
import { readOne, stateOf } from "./agent-review-shared.ts";
import type { ApprovedFinding } from "./agent-review-types.ts";

/**
 * Reads maintainer approvals and cleared boxes from the CI master comment of
 * the pull request, so that changes made on GitHub count in the local review.
 */
export function ciApprovalState({
  repository,
  pull,
}: {
  repository: string;
  pull: { number: number } | undefined;
}): {
  accepted: ApprovedFinding[];
  cleared: { rule: string; file: string; quote: string }[];
} {
  if (!pull) {
    return { accepted: [], cleared: [] };
  }
  try {
    const master = reviewComment({ repository, number: pull.number });
    if (!master?.body.startsWith(MASTER_MARKER)) {
      return { accepted: [], cleared: [] };
    }
    const ciState = stateOf(master.body);
    if (!ciState) {
      return { accepted: [], cleared: [] };
    }
    if (!process.env.TEMPLATE_MAINTAINERS) {
      try {
        process.env.TEMPLATE_MAINTAINERS = readOne<{ value: string }>(
          `repos/${repository}/actions/variables/TEMPLATE_MAINTAINERS`,
        ).value;
      } catch {
        // Stored acceptances in the master state still apply without the variable.
      }
    }
    const ciAccepted = acceptances({
      repository,
      number: pull.number,
      issues: ciState.issues,
      master,
    });
    const accepted = ciState.issues
      .filter(
        (issue) =>
          ciAccepted.has(issue.id) &&
          issue.rule !== undefined &&
          permitsApproval(issue),
      )
      .map((issue) => ({
        rule: issue.rule!,
        file: issue.file,
        quote: issue.quote,
        login: ciAccepted.get(issue.id),
      }));
    const cleared = ciState.issues
      .filter(
        (issue) =>
          issue.rule !== undefined &&
          ((issue.status === "accepted" && !ciAccepted.has(issue.id)) ||
            (issue.status === "open" &&
              issue.reason === "A maintainer cleared its box.")),
      )
      .map((issue) => ({
        rule: issue.rule!,
        file: issue.file,
        quote: issue.quote,
      }));
    return { accepted, cleared };
  } catch {
    return { accepted: [], cleared: [] };
  }
}
