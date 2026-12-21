import { SENSITIVE_RULES } from "./agent-review-constants.ts";
import { followUp } from "./agent-review-followup.ts";
import { generatedFiles } from "./agent-review-generated.ts";
import {
  commitWithQuote,
  mergeFindings,
  quoteIsInFile,
} from "./agent-review-findings.ts";
import { scopeOf } from "./agent-review-prompt.ts";
import { ruleNames } from "./agent-review-rules.ts";
import { scriptFindings } from "./agent-review-script-findings.ts";
import { flatten } from "./agent-review-shared.ts";
import { syncedTemplateFiles } from "./agent-review-template.ts";
import type {
  ApprovedFinding,
  Changes,
  Deleted,
  EarlierReview,
  Issue,
  ModelResult,
  Range,
  Read,
  ReviewEvent,
  ReviewState,
  Scope,
} from "./agent-review-types.ts";
import { isOpenFinding } from "./agent-review-view.ts";

/**
 * Combines the results of the models and the findings of the scripts into
 * the issues of the review. CI and `pnpm run review:local` both use it, so
 * that the two judge a review in the same way.
 */
export function judgeReview({
  models,
  range,
  earlier,
  state,
  accepted,
  approvedFindings = [],
  review,
  head,
  event,
  local = false,
}: {
  models: ModelResult[];
  range: Range;
  earlier: EarlierReview | undefined;
  state: ReviewState;
  accepted: Map<string, string | undefined>;
  approvedFindings?: ApprovedFinding[] | undefined;
  review: number;
  head: string;
  event: ReviewEvent;
  /** The scope of `pnpm run review:local`, as `scopeOf()` takes it. */
  local?: boolean;
}): {
  issues: Issue[];
  changes: Changes;
  blockers: number;
  deleted: Deleted;
  read: Read;
  scope: Scope;
} {
  const allNotes = models.flatMap((model) => model.notes);
  const found = [
    ...models.flatMap((model) => model.findings),
    ...scriptFindings(range),
  ];
  const generated = generatedFiles(
    [...found, ...allNotes].map((finding) => finding.file),
  );
  const synced = syncedTemplateFiles(range);
  const rules = ruleNames();
  const deleted = { generated: 0, synced: 0, quote: 0, rule: 0 };
  // A generated or synced template file can still hold a real secret or
  // personal data, so the sensitive rules apply to it too.
  const keepFile = (finding: {
    file: string;
    rule?: string | undefined;
  }): boolean => {
    if (SENSITIVE_RULES.has(finding.rule)) {
      return true;
    }
    if (generated.has(finding.file)) {
      deleted.generated += 1;
      return false;
    }
    if (synced.has(finding.file)) {
      deleted.synced += 1;
      return false;
    }
    return true;
  };
  const kept = found
    .filter(keepFile)
    .map((finding) =>
      SENSITIVE_RULES.has(finding.rule)
        ? { ...finding, commit: commitWithQuote(finding, range) }
        : finding,
    )
    .filter((finding) => {
      const sensitive = SENSITIVE_RULES.has(finding.rule);
      const reason = !rules.has(finding.rule)
        ? "rule"
        : !(sensitive ? finding.commit : quoteIsInFile(finding))
          ? "quote"
          : undefined;
      if (reason) {
        deleted[reason] += 1;
        console.log(
          `Deleted a finding of ${finding.models.join(", ")}, because ${reason === "rule" ? `"${finding.rule}" is not a rule of the review` : `its quote is not in ${finding.file}`}${sensitive ? "." : `: ${flatten(finding.quote).slice(0, 200)}`}`,
        );
      }
      return !reason;
    });
  const checkedNotes = allNotes.filter(keepFile);
  const notes = checkedNotes.filter(quoteIsInFile);
  deleted.quote += checkedNotes.length - notes.length;

  const scope = scopeOf(event, earlier, { local });
  // A model that failed did not read the changes, so the next review reads
  // them again, from the commit that each model read.
  const read: Read = models.every((model) => model.state !== "failed")
    ? { reviewed: head, base: range.base }
    : { reviewed: earlier?.reviewed, base: earlier?.base };
  const earlierGenerated = generatedFiles(
    state.issues.map((issue) => issue.file),
  );
  deleted.generated += state.issues.filter(
    (issue) =>
      issue.status !== "fixed" &&
      earlierGenerated.has(issue.file) &&
      !SENSITIVE_RULES.has(issue.rule),
  ).length;
  deleted.synced += state.issues.filter(
    (issue) =>
      issue.status !== "fixed" &&
      !earlierGenerated.has(issue.file) &&
      synced.has(issue.file) &&
      !SENSITIVE_RULES.has(issue.rule),
  ).length;
  const { issues, changes } = followUp({
    issues: state.issues,
    generated: earlierGenerated,
    synced,
    findings: mergeFindings(kept),
    notes: mergeFindings(notes),
    models,
    accepted,
    approvedFindings,
    review,
    head,
  });
  const blockers =
    issues.filter(isOpenFinding).length +
    models.filter((model) => model.state === "failed").length;
  return { issues, changes, blockers, deleted, read, scope };
}
