// `pnpm run review:sign-off --pr <number>` posts the sign-off of a passed
// `pnpm run review:local --pr <number>`, with the `gh` login of this machine.
// It changes no branch, so it also works for a pull request from a fork.
// docs/agents/agent-review.md describes it.

import { localPassBody, pullTextHash } from "./agent-review-local-pass.ts";
import {
  approvedOf,
  localStateFile,
  readLocalState,
} from "./agent-review-local-state.ts";
import {
  checkMaintainer,
  Refusal,
  requestVerdict,
} from "./agent-review-maintainer.ts";
import { mergeBase } from "./agent-review-plan.ts";
import { pullStateName, readOpenPull } from "./agent-review-pull.ts";
import { reviewIssues } from "./agent-review-rules.ts";
import { callApi, count, repositoryName } from "./agent-review-shared.ts";
import { isOpenFinding } from "./agent-review-view.ts";

function signOff(): void {
  const args = process.argv.slice(2).filter((argument) => argument !== "--");
  if (args.length !== 2 || args[0] !== "--pr" || !/^[1-9]\d*$/.test(args[1]!)) {
    throw new Refusal("Usage: pnpm run review:sign-off --pr <number>");
  }
  const number = Number(args[1]);
  const repository = repositoryName();
  const pull = readOpenPull(repository, number);
  const review = `Run pnpm run review:local --pr ${number} first.`;
  const state = readLocalState(localStateFile(pullStateName(number)));
  if (!state) {
    throw new Refusal(
      `No local review of pull request ${number} exists. ${review}`,
    );
  }
  if (state.complete !== true) {
    throw new Refusal(`A model failed in the last local review. ${review}`);
  }
  const head = pull.head.sha;
  if (state.head !== head || state.reviewed !== head) {
    throw new Refusal(
      `The local review read ${state.head}, and the head is ${head}. ${review}`,
    );
  }
  const text = pullTextHash(pull);
  if (state.pull !== number || state.text !== text) {
    throw new Refusal(
      `The title or the description changed after the local review. ${review}`,
    );
  }
  const base = mergeBase({ repository, base: pull.base.sha, head });
  if (!base || state.base !== base) {
    throw new Refusal(
      `The merge base changed after the local review, or GitHub did not give it. ${review}`,
    );
  }
  const open = reviewIssues(state.issues).filter(isOpenFinding);
  if (open.length > 0) {
    throw new Refusal(
      `The local review has ${count(open.length, "open finding")}: ${open.map(({ id }) => id).join(", ")}.`,
    );
  }
  const login = checkMaintainer(repository);
  callApi({
    method: "POST",
    route: `repos/${repository}/issues/${number}/comments`,
    body: {
      body: localPassBody({
        head,
        base,
        text,
        approved: approvedOf(state.issues),
      }),
    },
  });
  console.log(`${login} signed off the local review of ${head}.`);
  if (pull.draft) {
    console.log("The check reads the sign-off when the draft is ready.");
  } else {
    requestVerdict({ repository, number, labels: pull.labels });
  }
}

try {
  signOff();
} catch (error) {
  console.log(
    error instanceof Refusal
      ? error.message
      : `The sign-off stopped: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 2;
}
