import { LABEL } from "./agent-review-constants.ts";
import { callApi, isMaintainer, readOne } from "./agent-review-shared.ts";

/** A command of the review stops, and its message says what to do. */
export class Refusal extends Error {}

export function checkMaintainer(repository: string): string {
  const { login } = readOne<{ login: string }>("user");
  let list: string;
  try {
    list = readOne<{ value: string }>(
      `repos/${repository}/actions/variables/TEMPLATE_MAINTAINERS`,
    ).value;
  } catch {
    console.log(
      `warning: GitHub refused the read of TEMPLATE_MAINTAINERS, so the script cannot confirm that ${login} is a maintainer.`,
    );
    return login;
  }
  process.env.TEMPLATE_MAINTAINERS = list;
  if (!isMaintainer(login)) {
    throw new Refusal(
      `${login} is not in TEMPLATE_MAINTAINERS, so the review would not count the approval of this login.`,
    );
  }
  return login;
}

/** Makes the "Agent review" check read the decisions of a maintainer again. */
export function requestVerdict({
  repository,
  number,
  labels,
}: {
  repository: string;
  number: number;
  labels: { name: string }[];
}): void {
  const route = `repos/${repository}/issues/${number}/labels`;
  // GitHub starts a run only when a label is added.
  if (labels.some((label) => label.name === LABEL)) {
    callApi({ method: "DELETE", route: `${route}/${LABEL}` });
  }
  callApi({ method: "POST", route, body: { labels: [LABEL] } });
  console.log(`Added the label ${LABEL}.`);
  console.log(
    `The "Agent review" check gives the result in about a minute: https://github.com/${repository}/pull/${number}/checks`,
  );
}
