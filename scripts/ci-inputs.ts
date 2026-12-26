// Single source of truth for CI and local `pr:ready` input hashes. Uses only
// built-in Node modules so the `plan` job in `.github/workflows/ci.yml` can run
// it without installing workspace dependencies.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const JOB_NAMES = [
  "appTests",
  "browser",
  "liveStart",
  "scriptTests",
] as const;

export type CiJobName = (typeof JOB_NAMES)[number];
export type CiInputHashes = Record<CiJobName, string>;

export interface StageEntry {
  mode: string;
  sha: string;
  file: string;
}

// Local shipping never runs these jobs, and hosted CI runs them on the ready
// pull request. `scriptTests` is not here: it runs `check:scripts`, which
// tests the shipping commands and their sign-off, so it stays a local gate.
export const HOSTED_ONLY_JOBS = ["appTests", "browser", "liveStart"] as const;

export type HostedOnlyJobName = (typeof HOSTED_ONLY_JOBS)[number];

export interface ProjectCiInputs {
  exclude?: Partial<Record<CiJobName, string[]>>;
  include?: Partial<Record<CiJobName, string[]>>;
  hostedOnly?: HostedOnlyJobName[];
}

export const PROJECT_INPUTS_FILE = "scripts/ci-inputs.project.json";

// Changing the workflow, marker lookup action, hash rules, or shared workspace
// toolchain invalidates every job marker so old caches cannot hide workflow or
// dependency changes.
const ALWAYS_INCLUDED = new Set([
  ".github/workflows/ci.yml",
  ".github/actions/find-markers/action.yml",
  "scripts/ci-browser-skip-blocked.sh",
  "scripts/ci-main-markers.sh",
  "scripts/ci-inputs.ts",
  PROJECT_INPUTS_FILE,
  ".nvmrc",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "tsconfig.base.json",
]);

const APP_TESTS_EXCLUDED_DIRS = [
  "docs/",
  ".agents/",
  ".claude/",
  ".codex/",
  "workflows/",
  ".beads/",
  "lint/",
  "testing/",
  "scripts/",
  ".github/",
  "client/src/features/core/tests/browser/",
] as const;

const APP_TESTS_EXCLUDED_FILES = new Set([
  "e2e.config.ts",
  "e2e.mobile.config.ts",
  "renovate.json",
  ".oxlintrc.json",
  "oxlint.project.json",
  "knip.jsonc",
  "knip.project.ts",
  ".prettierrc.json",
  ".prettierignore",
  ".prettierignore.project",
  ".eslintignore",
  "registry.json",
  "registry.project.json",
  "template-version.json",
  ".gitattributes",
  "client/playwright.config.ts",
]);

// `client/src/features/core/tests/api-change-routes.test.ts` reads both route
// exemption files directly through `readFileSync`, outside module imports.
const APP_TESTS_FORCE_INCLUDED_FILES = new Set([
  "lint/api-route-lists.json",
  "lint.project.json",
]);

// Core React test helpers and toast runtime loaded by Vitest tests.
// `scripts/check-app-test-inputs.ts` verifies that no Vitest test can reach
// any other `.tsx` or `.css` file at runtime.
const APP_TESTS_INCLUDED_UI_FILES = new Set([
  "client/src/features/core/logic/use-logic-test-app.tsx",
  "client/src/features/core/ui/coss/button.tsx",
  "client/src/features/core/ui/coss/spinner.tsx",
  "client/src/features/core/ui/coss/toast.tsx",
  "client/src/features/core/ui/frontend-app-context.tsx",
  "client/src/features/core/ui/keep-alive-outlet.tsx",
]);

const APP_SRC_ROOT = /^(client|server|common)\//;
const CLIENT_SCREENS_DIR = /^client\/src\/features\/[^/]+\/screens\//;
const CLIENT_VITEST_FILE = /^client\/src\/.*\.test\.tsx?$/;
const SCRIPT_TESTS_EXCLUDED = [
  /^(client|server|common)\/src\//,
  /^testing\/e2e\/(scenarios|page-objects|mobile)\//,
] as const;
const SCRIPT_TESTS_FORCE_INCLUDE = [
  /^client\/src\/features\/core\/(ui\/(coss\/|coss\.css$)|tests\/)/,
  /^server\/src\/features\/(core|ai)\//,
] as const;

const LIVE_START_FILES = new Set([
  ".env.example",
  "scripts/check-live-start.ts",
  "scripts/dev-database.ts",
]);

function matchesRule(rule: string, file: string): boolean {
  if (rule.endsWith("/")) {
    return file.startsWith(rule);
  }
  if (rule.endsWith("*")) {
    return file.startsWith(rule.slice(0, -1));
  }
  return file === rule;
}

function validateRuleList(value: unknown, label: string): string[] {
  if (
    !Array.isArray(value) ||
    !value.every(
      (entry) =>
        typeof entry === "string" &&
        entry.length > 0 &&
        !path.isAbsolute(entry) &&
        !entry.includes("\\") &&
        !entry.split("/").includes(".."),
    )
  ) {
    throw new Error(
      `Invalid ${PROJECT_INPUTS_FILE}: ${label} must be a list of relative paths.`,
    );
  }
  return value;
}

function parseRuleSection(
  raw: unknown,
  sectionName: string,
): Partial<Record<CiJobName, string[]>> | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error(
      `Invalid ${PROJECT_INPUTS_FILE}: ${sectionName} must be an object.`,
    );
  }
  const result: Partial<Record<CiJobName, string[]>> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!JOB_NAMES.includes(key as CiJobName)) {
      throw new Error(
        `Invalid ${PROJECT_INPUTS_FILE}: unknown job "${key}" in ${sectionName}.`,
      );
    }
    result[key as CiJobName] = validateRuleList(value, `${sectionName}.${key}`);
  }
  return result;
}

function parseHostedOnly(raw: unknown): HostedOnlyJobName[] | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!Array.isArray(raw)) {
    throw new Error(
      `Invalid ${PROJECT_INPUTS_FILE}: hostedOnly must be a list of job names.`,
    );
  }
  for (const entry of raw) {
    if (!HOSTED_ONLY_JOBS.includes(entry as HostedOnlyJobName)) {
      throw new Error(
        `Invalid ${PROJECT_INPUTS_FILE}: hostedOnly cannot contain ${JSON.stringify(entry)}. Use only ${HOSTED_ONLY_JOBS.join(", ")}.`,
      );
    }
  }
  return raw as HostedOnlyJobName[];
}

export function loadProjectCiInputs(root: string): ProjectCiInputs {
  const file = path.join(root, PROJECT_INPUTS_FILE);
  if (!existsSync(file)) {
    return {};
  }
  const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`Invalid ${PROJECT_INPUTS_FILE}: root must be an object.`);
  }
  for (const key of Object.keys(parsed as Record<string, unknown>)) {
    if (key !== "exclude" && key !== "include" && key !== "hostedOnly") {
      throw new Error(
        `Invalid ${PROJECT_INPUTS_FILE}: unknown field "${key}".`,
      );
    }
  }
  const record = parsed as Record<string, unknown>;
  const exclude = parseRuleSection(record.exclude, "exclude");
  const include = parseRuleSection(record.include, "include");
  const hostedOnly = parseHostedOnly(record.hostedOnly);
  return {
    ...(exclude ? { exclude } : {}),
    ...(include ? { include } : {}),
    ...(hostedOnly ? { hostedOnly } : {}),
  };
}

export function matchesJobInput(
  job: CiJobName,
  file: string,
  project: ProjectCiInputs = {},
): boolean {
  if (ALWAYS_INCLUDED.has(file)) {
    return true;
  }
  if (project.include?.[job]?.some((rule) => matchesRule(rule, file))) {
    return true;
  }
  if (project.exclude?.[job]?.some((rule) => matchesRule(rule, file))) {
    return false;
  }
  switch (job) {
    case "appTests": {
      if (APP_TESTS_FORCE_INCLUDED_FILES.has(file)) {
        return true;
      }
      if (file.endsWith(".md") && !APP_SRC_ROOT.test(file)) {
        return false;
      }
      if (
        APP_TESTS_EXCLUDED_FILES.has(file) ||
        APP_TESTS_EXCLUDED_DIRS.some((dir) => file.startsWith(dir)) ||
        CLIENT_SCREENS_DIR.test(file)
      ) {
        return false;
      }
      if (
        file.startsWith("client/src/") &&
        (file.endsWith(".tsx") || file.endsWith(".css")) &&
        !file.endsWith(".test.tsx") &&
        !APP_TESTS_INCLUDED_UI_FILES.has(file)
      ) {
        return false;
      }
      return true;
    }
    case "browser": {
      if (file.startsWith("server/") || file.startsWith("common/")) {
        return true;
      }
      if (file.startsWith("client/")) {
        return !CLIENT_VITEST_FILE.test(file);
      }
      return false;
    }
    case "liveStart": {
      return (
        file.startsWith("server/") ||
        file.startsWith("common/") ||
        LIVE_START_FILES.has(file)
      );
    }
    case "scriptTests": {
      return (
        SCRIPT_TESTS_EXCLUDED.every((pattern) => !pattern.test(file)) ||
        SCRIPT_TESTS_FORCE_INCLUDE.some((pattern) => pattern.test(file))
      );
    }
  }
}

export function readGitEntries(root: string, ref?: string): StageEntry[] {
  const args = ref
    ? ["ls-tree", "-r", "--full-tree", "-z", ref]
    : ["ls-files", "--stage", "-z"];
  const output = execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 1 << 28,
  });
  const entries: StageEntry[] = [];
  for (const record of output.split("\0")) {
    if (!record) {
      continue;
    }
    const tab = record.indexOf("\t");
    if (tab === -1) {
      continue;
    }
    const meta = record.slice(0, tab).split(" ");
    const file = record.slice(tab + 1);
    const mode = meta[0]!;
    const sha = ref ? meta[2]! : meta[1]!;
    entries.push({ mode, sha, file });
  }
  entries.sort((left, right) =>
    left.file < right.file ? -1 : left.file > right.file ? 1 : 0,
  );
  return entries;
}

export function hashJobInputs(
  entries: readonly StageEntry[],
  project: ProjectCiInputs = {},
): CiInputHashes {
  const result = {} as CiInputHashes;
  for (const job of JOB_NAMES) {
    const hash = createHash("sha256");
    for (const entry of entries) {
      if (matchesJobInput(job, entry.file, project)) {
        hash.update(`${entry.mode} ${entry.sha}\t${entry.file}\n`);
      }
    }
    result[job] = hash.digest("hex");
  }
  return result;
}

export function computeRepoInputHashes(
  root: string,
  ref?: string,
): CiInputHashes {
  const project = loadProjectCiInputs(root);
  return hashJobInputs(readGitEntries(root, ref), project);
}

export function cacheKeysFromHashes(hashes: CiInputHashes) {
  return {
    key: `ci-passed-${hashes.appTests}`,
    "scripts-key": `scripts-passed-${hashes.scriptTests}`,
    "browser-key": `browser-passed-${hashes.browser}`,
    "live-start-key": `live-start-passed-${hashes.liveStart}`,
  };
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  const root = process.cwd();
  const hashes = computeRepoInputHashes(root);
  const keys = cacheKeysFromHashes(hashes);
  if (process.argv.includes("--github-output")) {
    const outputFile = process.env.GITHUB_OUTPUT;
    const lines =
      Object.entries(keys)
        .map(([name, value]) => `${name}=${value}`)
        .join("\n") + "\n";
    if (outputFile) {
      appendFileSync(outputFile, lines);
    } else {
      process.stdout.write(lines);
    }
  } else {
    process.stdout.write(JSON.stringify({ hashes, keys }, null, 2) + "\n");
  }
}
