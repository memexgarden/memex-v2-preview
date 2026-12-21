// Uses only Node built-ins, so the plan step of the hosted job can decide
// without installing dependencies. Registrations import heavy modules inside
// their functions for the same reason.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { counts } from "./report.mjs";

// A project registers its journey in the first file. The second one is the
// template's own gallery benchmark, which no project receives.
export const registrations = [
  "testing/performance.project.mjs",
  "testing/performance.template.mjs",
];
const runner = "testing/performance/";

const git = (...args) =>
  execFileSync("git", args, { maxBuffer: 256 * 1024 * 1024 });
const lines = (buffer) => buffer.toString().split("\0").filter(Boolean);
const strings = (value) =>
  Array.isArray(value) &&
  value.every((entry) => typeof entry === "string" && entry !== "");

export function validate(project) {
  const problems = [];
  if (project === undefined) {
    problems.push(
      "no default export. A file from an earlier template sync is not a registration: delete it, or export a registration as docs/agents/testing.md says",
    );
    return problems;
  }
  for (const field of ["dataset", "journeyVersion"]) {
    if (typeof project[field] !== "string" || !project[field]) {
      problems.push(field + " must be a non-empty string");
    }
  }
  for (const field of ["local", "hosted"]) {
    if (typeof project.automatic?.[field] !== "boolean") {
      problems.push("automatic." + field + " must be true or false");
    }
  }
  if (
    !strings(project.paths?.include) ||
    !project.paths.include.length ||
    !strings(project.paths?.exclude ?? [])
  ) {
    problems.push("paths.include and paths.exclude must list paths");
  }
  if (
    !strings(project.metrics) ||
    !project.metrics.length ||
    project.metrics.some((metric) => !counts.includes(metric))
  ) {
    problems.push("metrics must list some of: " + counts.join(", "));
  }
  if (!Number.isFinite(project.threshold) || project.threshold <= 0) {
    problems.push("threshold must be a number above 0");
  }
  if (
    typeof project.probe?.rows !== "string" ||
    typeof project.probe?.rowKey !== "string"
  ) {
    problems.push("probe.rows and probe.rowKey must be strings");
  }
  for (const field of ["chromium", "start", "journey"]) {
    if (typeof project[field] !== "function") {
      problems.push(field + " must be a function");
    }
  }
  return problems;
}

// No registration means the project has no performance checks. Each
// registration has its baseline next to it.
export async function loadProject() {
  const registration = registrations.find((file) => existsSync(file));
  if (!registration) {
    return null;
  }
  const module = await import(pathToFileURL(resolve(registration)).href);
  const problems = validate(module.default);
  if (problems.length) {
    throw new Error(
      "Invalid " + registration + ":\n- " + problems.join("\n- "),
    );
  }
  return {
    ...module.default,
    files: {
      registration,
      baseline: registration.replace(/\.mjs$/, ".baseline.json"),
    },
  };
}

// The registration, its baseline and the runner always count as inputs.
export const pathspecs = (project) => [
  ...project.paths.include,
  project.files.registration,
  project.files.baseline,
  runner,
  ...(project.paths.exclude ?? []).map((entry) => ":(exclude)" + entry),
];

// A pull request in CI compares with its base branch. A local checkout
// compares with the default branch of origin, as `pr:ship` does.
export function baseRef() {
  if (
    process.env.PROJECT_PUBLISH_ROOT === process.cwd() &&
    process.env.PROJECT_PUBLISH_BASE
  ) {
    return process.env.PROJECT_PUBLISH_BASE;
  }
  if (process.env.GITHUB_BASE_REF) {
    return "origin/" + process.env.GITHUB_BASE_REF;
  }
  try {
    return git("symbolic-ref", "--short", "refs/remotes/origin/HEAD")
      .toString()
      .trim();
  } catch {
    throw new Error(
      "No default branch for origin. Run `git remote set-head origin --auto`.",
    );
  }
}

// The same selection runs locally and in the hosted job: committed and
// uncommitted changes since the merge base, plus untracked files.
export function changedInputs(project, base) {
  const specs = pathspecs(project);
  const mergeBase = git("merge-base", base, "HEAD").toString().trim();
  return [
    ...new Set([
      ...lines(
        git(
          "diff",
          "-z",
          "--name-only",
          "--no-renames",
          mergeBase,
          "--",
          ...specs,
        ),
      ),
      ...lines(
        git("ls-files", "-z", "--others", "--exclude-standard", "--", ...specs),
      ),
    ]),
  ].toSorted();
}

// Identifies the state of every input, so a pass stays valid across commits
// that change no input.
export function inputKey(project) {
  const specs = pathspecs(project);
  const digest = createHash("sha256")
    .update(git("ls-files", "-s", "-z", "--", ...specs))
    .update(git("diff", "--binary", "--", ...specs));
  for (const file of lines(
    git("ls-files", "-z", "--others", "--exclude-standard", "--", ...specs),
  ).toSorted()) {
    digest.update(file).update(readFileSync(file));
  }
  return digest.digest("hex");
}
