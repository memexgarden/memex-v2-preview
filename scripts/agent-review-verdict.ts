import {
  LABEL,
  MARKER_FIELDS,
  MASTER_MARKER,
  MINIMIZE_QUERY,
} from "./agent-review-constants.ts";
import { acceptances } from "./agent-review-followup.ts";
import { modelResult } from "./agent-review-findings.ts";
import { judgeReview } from "./agent-review-judge.ts";
import { lineComments, markLines } from "./agent-review-lines.ts";
import { masterBody } from "./agent-review-master.ts";
import { reviewComment } from "./agent-review-plan.ts";
import {
  permitsApproval,
  reviewIssues,
  rulePermitsApproval,
} from "./agent-review-rules.ts";
import {
  are,
  callApi,
  count,
  errorMessage,
  flatten,
  kindOf,
  rangeOf,
  readEvent,
  readOne,
  stateOf,
  unpack,
} from "./agent-review-shared.ts";
import { summaryBody } from "./agent-review-summary.ts";
import type {
  ApprovedFinding,
  EarlierReview,
  GithubComment,
  Issue,
  LocalSignOff,
  ModelResult,
  ReviewEvent,
  ReviewRecord,
  ReviewState,
} from "./agent-review-types.ts";
import { isOpen, isOpenFinding, viewOf } from "./agent-review-view.ts";

/**
 * Hides the summary of the earlier review as outdated, so that the pull
 * request shows only the newest one. The master comment links each summary.
 */
function hideSummary(node: string): void {
  try {
    const result = callApi<{ errors?: unknown }>({
      method: "POST",
      route: "graphql",
      body: { query: MINIMIZE_QUERY, variables: { id: node } },
    });
    if (result?.errors) {
      throw new Error(JSON.stringify(result.errors));
    }
  } catch (error) {
    console.log(
      `::warning title=Agent review::GitHub did not hide the summary of the earlier review: ${flatten(errorMessage(error)).slice(0, 300)}`,
    );
  }
}

// The master comment has each issue, so a line comment that GitHub refuses
// must not stop the verdict.
const lineFailed = (error: unknown) =>
  console.log(
    `::warning title=Agent review::GitHub refused a line comment: ${flatten(errorMessage(error)).slice(0, 300)}`,
  );

/**
 * After a maintainer's sign-off of `review:local`, the local models stand in
 * for the models of CI. They report only the permitted findings that the
 * maintainer approved locally, so only unapproved findings of the scripts can
 * stay open.
 */
const signedOff = ({
  login,
  url,
  approved = [],
}: LocalSignOff): ModelResult => ({
  name: "Local review",
  model: `[signed off by ${login}](${url})`,
  state: "ok",
  findings: approved
    .filter((item) => rulePermitsApproval(item.rule))
    .map((item) => ({ ...item, models: ["Local review"] })),
  notes: [],
  statuses: [],
});

const jobModels = (): ModelResult[] => [
  modelResult({
    name: "Claude",
    model: `${process.env.CLAUDE_MODEL}, ${process.env.CLAUDE_EFFORT}`,
    job: process.env.CLAUDE_JOB,
  }),
  modelResult({
    name: "Codex",
    model: `${process.env.CODEX_MODEL}, ${process.env.CODEX_EFFORT}`,
    job: process.env.CODEX_JOB,
  }),
];

function reviewVerdict(
  event: ReviewEvent,
  signOff: LocalSignOff | undefined,
): boolean {
  const repository = event.repository.full_name;
  const pull = event.pull_request;
  const head = pull.head.sha;
  const current = readOne<{ head: { sha: string } }>(
    `repos/${repository}/pulls/${pull.number}`,
  ).head.sha;
  if (current !== head) {
    console.log(`A newer push (${current}) replaced the review of ${head}.`);
    return true;
  }
  // The Claude job stops when a newer review of the pull request starts. That
  // review posts the result, and a second result for the head would count each
  // change two times.
  if (
    !signOff &&
    (JSON.parse(process.env.CLAUDE_JOB || "{}") as { result?: string })
      .result === "cancelled"
  ) {
    console.log(
      "Something cancelled the Claude job: a newer review of this head, a person, or the time limit. So this review posts nothing. When no newer review runs, run the review again.",
    );
    return false;
  }

  const models = signOff ? [signedOff(signOff)] : jobModels();
  if (models.every((model) => model.state === "not-configured")) {
    console.log(
      "No model is set up, so nothing reviewed the pull request. docs/agents/agent-review.md has the secrets.",
    );
    return true;
  }

  const range = rangeOf(event);
  const earlier = unpack<EarlierReview>(process.env.EARLIER_REVIEW);
  // The plan job read the master comment before the models ran, and a
  // maintainer can have checked a box since then.
  const master = earlier?.master
    ? readOne<GithubComment>(
        `repos/${repository}/issues/comments/${earlier.comment}`,
      )
    : undefined;
  const state: ReviewState = (master && stateOf(master.body)) ?? {
    issues: earlier?.issues ?? [],
    reviews: [],
  };
  const review = state.reviews.length + 1;
  const approvedFindings: ApprovedFinding[] = signOff
    ? (signOff.approved ?? [])
        .filter((item) => rulePermitsApproval(item.rule))
        .map((item) => ({
          rule: item.rule,
          file: item.file,
          quote: item.quote,
          login: signOff.login,
        }))
    : [];
  const { issues, changes, blockers, deleted, read, scope } = judgeReview({
    models,
    range,
    earlier,
    state,
    accepted: acceptances({
      repository,
      number: pull.number,
      issues: state.issues,
      master,
    }),
    approvedFindings,
    review,
    head,
    event,
  });
  const thisReview: ReviewRecord = {
    number: review,
    head,
    from: scope.from === scope.base ? undefined : scope.from,
    added: changes.added.length,
    addressed: changes.fixed.length + changes.accepted.length,
    open: issues.filter(isOpen).length,
  };
  const reviews: ReviewRecord[] = [...state.reviews, thisReview];
  const view = viewOf({
    repository,
    number: pull.number,
    head,
    issues,
    reviews,
  });
  const masterOf = (shown: Issue[]) =>
    masterBody({
      view,
      repository,
      issues: shown,
      reviews,
      head,
      read,
      blockers,
      models,
      deleted,
    });
  const commentsRoute = `repos/${repository}/issues/${pull.number}/comments`;

  // The first review posts the master comment. Each later review posts a
  // summary, and not only an edit, so that GitHub sends a notification.
  let posted: GithubComment | undefined = master;
  if (master) {
    const body = summaryBody({
      view,
      issues,
      changes,
      review,
      head,
      scope,
      masterUrl: `${view.pullUrl}#issuecomment-${master.id}`,
      blockers,
      models,
      deleted,
    });
    console.log(body);
    const summary = callApi<GithubComment>({
      method: "POST",
      route: commentsRoute,
      body: { body },
    });
    Object.assign(thisReview, {
      url: summary?.html_url,
      node: summary?.node_id,
    });
  } else {
    const { body, full } = masterOf(issues);
    console.log(full);
    posted = callApi<GithubComment>({
      method: "POST",
      route: commentsRoute,
      body: { body },
    });
    thisReview.url = posted?.html_url;
  }
  const masterUrl = posted?.id
    ? `${view.pullUrl}#issuecomment-${posted.id}`
    : view.pullUrl;

  let comments: ReturnType<typeof lineComments> = [];
  try {
    comments = lineComments({ added: changes.added, range, view });
    if (comments.length > 0) {
      // A review that requests changes blocks the merge until a person
      // dismisses it, also after a maintainer accepts the issues with their
      // boxes. The check already fails while a rule violation is open.
      callApi({
        method: "POST",
        route: `repos/${repository}/pulls/${pull.number}/reviews`,
        body: {
          commit_id: head,
          event: "COMMENT",
          body: `${count(comments.length, "new issue")} of the agent review ${are(comments.length)} on lines of this change. The [master comment](${masterUrl}) of the agent review has each issue, and the result of the check.`,
          comments,
        },
      });
    }
  } catch (error) {
    lineFailed(error);
  }
  let addresses = new Map<string, string | undefined>();
  if (issues.length > 0) {
    try {
      addresses = markLines({
        repository,
        number: pull.number,
        issues,
        fixed: changes.fixed,
        accepted: changes.accepted,
        link: view.reviewLink(review),
      });
    } catch (error) {
      lineFailed(error);
    }
  }
  const linked = issues.map((issue) =>
    !issue.lineComment && addresses.has(issue.id)
      ? { ...issue, lineComment: addresses.get(issue.id) }
      : issue,
  );
  if (
    posted?.id &&
    (master || linked.some((issue, index) => issue !== issues[index]))
  ) {
    const { body, full } = masterOf(linked);
    if (master) {
      console.log(full);
    }
    callApi({
      method: "PATCH",
      route: `repos/${repository}/issues/comments/${posted.id}`,
      body: { body },
    });
  }
  const earlierSummary = state.reviews.at(-1)?.node;
  if (master && earlierSummary) {
    hideSummary(earlierSummary);
  }

  if (
    pull.labels.some((label) => label.name === LABEL) &&
    (blockers > 0 || event.action === "labeled")
  ) {
    callApi({
      method: "DELETE",
      route: `repos/${repository}/issues/${pull.number}/labels/${LABEL}`,
    });
    console.log(`Removed the ${LABEL} label.`);
  }
  if (blockers === 0) {
    return true;
  }
  console.log(
    `::error title=Agent review::The review has ${blockers} open ${blockers === 1 ? "item" : "items"}. Fix required findings and failed review jobs cannot be accepted.`,
  );
  return false;
}

function labelVerdict(event: ReviewEvent): boolean {
  const repository = event.repository.full_name;
  const pull = event.pull_request;
  const comment = reviewComment({ repository, number: pull.number });
  const marker = comment?.body.match(MARKER_FIELDS);
  if (!comment || !marker || marker[1] !== pull.head.sha) {
    console.log(
      `::error title=Agent review::The review of ${pull.head.sha} has not finished. Its result replaces this one.`,
    );
    return false;
  }
  const passed = labelResult({
    repository,
    number: pull.number,
    comment,
    marker,
  });
  // GitHub starts a run only when a label is added, so the label must be gone
  // before a maintainer can add it again after more box changes.
  if (pull.labels.some((label) => label.name === LABEL)) {
    try {
      callApi({
        method: "DELETE",
        route: `repos/${repository}/issues/${pull.number}/labels/${LABEL}`,
      });
    } catch (error) {
      console.log(
        `::warning title=Agent review::GitHub did not remove the ${LABEL} label: ${flatten(errorMessage(error)).slice(0, 300)}`,
      );
    }
  }
  return passed;
}

function labelResult({
  repository,
  number,
  comment,
  marker,
}: {
  repository: string;
  number: number;
  comment: GithubComment;
  marker: RegExpMatchArray;
}): boolean {
  const state = stateOf(comment.body);
  if (!state) {
    console.log(
      "The earlier review has no issue state. Run a new review before the label can read the boxes.",
    );
    return false;
  }
  const accepted = acceptances({
    repository,
    number,
    issues: state.issues,
    master: comment.body.startsWith(MASTER_MARKER) ? comment : undefined,
  });
  const open = reviewIssues(state.issues).filter((issue) => {
    if (kindOf(issue) !== "F") {
      return false;
    }
    if (issue.status === "open") {
      return !(permitsApproval(issue) && accepted.has(issue.id));
    }
    return issue.status === "accepted" && !accepted.has(issue.id);
  });
  for (const issue of state.issues) {
    if (issue.status === "open" && accepted.has(issue.id)) {
      console.log(
        `${accepted.get(issue.id)} accepted ${issue.id} with its box.`,
      );
    }
  }
  for (const issue of open) {
    console.log(`${issue.id} stays open.`);
  }
  const failures =
    Number(marker[2]) - state.issues.filter(isOpenFinding).length;
  if (open.length === 0 && failures === 0) {
    console.log("The boxes accept each open finding of the review.");
    return true;
  }
  const items = open.length + Math.max(failures, 0);
  console.log(
    `::error title=Agent review::The review has ${items} open ${items === 1 ? "item" : "items"}. A maintainer accepts a finding with its checkbox. Findings that require a fix and failed review jobs cannot be accepted.`,
  );
  return false;
}

export function verdict(): boolean {
  const event = readEvent();
  if (process.env.MODE === "label") {
    return labelVerdict(event);
  }
  return reviewVerdict(
    event,
    process.env.MODE === "local"
      ? unpack<LocalSignOff>(process.env.LOCAL_SIGN_OFF)
      : undefined,
  );
}
