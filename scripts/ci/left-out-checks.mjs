// The root `check:*` scripts that `ci:checks:fast` does not run, each with its
// reason. The regex of `ci:checks:fast` in package.json does the selection, and
// `scripts/ci-check-selection.test.ts` fails when the two differ.

const TESTS_READ_THE_SOURCE =
  "the check with `:tests` has the same source files and options, and the tests";
const RUNS_TWO_CHECKS = "runs two of the other checks, for a person";
const WATCHES = "does not end";
const UPSTREAM = "not reproducible in this project yet; the template fixes it";

export const leftOutChecks = {
  "check:scripts": "the job Script tests and `ci:checks` run `test:scripts`",
  "check:ui": "`check:lint` runs it",
  "check:ext": TESTS_READ_THE_SOURCE,
  "check:backend": `${TESTS_READ_THE_SOURCE}. \`check:backend-functions\` has the rest`,
  "check:mobile": TESTS_READ_THE_SOURCE,
  "check:ext:all": RUNS_TWO_CHECKS,
  "check:backend:all": RUNS_TWO_CHECKS,
  "check:mobile:all": RUNS_TWO_CHECKS,
  "check:common:all": RUNS_TWO_CHECKS,
  "check:ext:watch": WATCHES,
  "check:backend:watch": WATCHES,
  "check:coss": UPSTREAM,
  "check:registry": UPSTREAM,
  "check:style-guide": UPSTREAM,
  "check:vendor": UPSTREAM,
  "check:template-owned-files": "`template-owned-files.yml` runs it",
};
