/* oxlint-disable no-console -- The command reports its checks in the terminal. */
// `pnpm run pr:check`: the local checks of a contributor before a pull
// request. It needs no AI login, maintainer sign-off, private credential or
// deployed app. Maintainers keep `pr:ship` and `pr:push`, whose `hostedOnly`
// jobs CI runs. This command runs every job whose inputs the branch changed:
//
// - `ci:checks:fast` (with Effect and the branch secret check), and
//   `test:scripts` when a script input changed. Hosted CI: "Checks" and
//   "Script tests".
// - Gitleaks on the commits of the branch, with the version and the options of
//   `.github/workflows/secret-scan.yml`. Hosted CI: "Gitleaks".
// - `test:app`, `test:browser` and `test:live-start`, each when its inputs
//   changed. They build the test backend that they use. Hosted CI: "Tests" and
//   "Browser tests and live start".
// - The parts of `ci:local:project` that run on any computer: the dashboard
//   rendering benchmark when enabled and its inputs changed (hosted CI: "Rendering
//   benchmark"), the customization checks of an instance, and the import check
//   of the mobile share receptor.
// - The builds of the extension, the mobile JavaScript, the Obsidian plugin,
//   the provider runtime, the SDK and the agent plugins, each when its inputs
//   changed. Hosted CI: "Distribution builds".
//
// It prints each check that it leaves to a maintainer. The native mobile
// review needs a Mac with Xcode, a simulator and provider keys, so only
// `ci:local:project` of `pr:ship` and `pr:push` runs it.
//
// The base is the merge base with the default branch of the `upstream`
// remote, or of `origin` when there is no `upstream`. Each check gets it in
// `MEMEX_PUBLISH_BASE`. The command stops at the first failure.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { loadProjectCiInputs } from "./ci-inputs.ts";
import { selectDistributions } from "./ci/build-distributions.mjs";
import { mobileReviewInputs } from "./dev/local-mobile-review-plan.mjs";
import {
  needsAppTests,
  needsBrowserTests,
  needsLiveStart,
  needsScriptTests,
} from "./pr-ready-checks.ts";

// The same release as `.github/workflows/secret-scan.yml`. The checksums come
// from `gitleaks_<version>_checksums.txt` of the release.
export const GITLEAKS_VERSION = "8.30.1";
export const GITLEAKS_SHA256: Record<string, string> = {
  darwin_arm64:
    "b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5",
  darwin_x64:
    "dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709",
  linux_arm64:
    "e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080",
  linux_x64: "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb",
};

export class CheckError extends Error {}

export interface Base {
  remote: string;
  branch: string;
  ref: string;
  commit: string;
}

export type Step =
  | { label: string; command: string[] }
  | { label: string; skipped: string }
  /** The branch needs the check, and a maintainer runs it. */
  | { label: string; omitted: string };

function git(root: string, ...args: string[]) {
  const result = spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 << 20,
  });
  return {
    ok: result.status === 0,
    stdout: (result.stdout ?? "").trim(),
    stderr: (result.stderr ?? "").trim(),
  };
}

function required(root: string, message: string, ...args: string[]) {
  const result = git(root, ...args);
  if (!result.ok) {
    throw new CheckError(`${message}\n${result.stderr}`.trim());
  }
  return result.stdout;
}

/**
 * The default branch of `upstream`, or of `origin` without `upstream`, after
 * a fetch, and its merge base with HEAD. A fork has its own `origin`, so its
 * `main` can be old.
 */
export function resolveBase(root: string): Base {
  const remotes = git(root, "remote").stdout.split("\n").filter(Boolean);
  const remote = ["upstream", "origin"].find((name) => remotes.includes(name));
  if (!remote) {
    throw new CheckError(
      "This checkout has no `upstream` or `origin` remote. In a fork, add the Memex repository: git remote add upstream <URL of the Memex repository>.",
    );
  }
  const symref = required(
    root,
    `Git could not read the default branch of ${remote}.`,
    "ls-remote",
    "--symref",
    remote,
    "HEAD",
  );
  const branch = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(symref)?.[1];
  if (!branch) {
    throw new CheckError(`${remote} names no default branch.`);
  }
  const ref = `${remote}/${branch}`;
  required(
    root,
    `Git could not fetch ${ref}.`,
    "fetch",
    "--quiet",
    "--no-tags",
    remote,
    `+refs/heads/${branch}:refs/remotes/${ref}`,
  );
  const shallow =
    git(root, "rev-parse", "--is-shallow-repository").stdout === "true";
  const commit = required(
    root,
    `HEAD has no commit in common with ${ref}.${shallow ? " This is a shallow clone. Get the full history: git fetch --unshallow." : ""}`,
    "merge-base",
    "HEAD",
    ref,
  );
  return { remote, branch, ref, commit };
}

export function changedFiles(root: string, base: string): string[] {
  return required(
    root,
    "Git could not list the changed files.",
    "diff",
    "--name-only",
    "--no-renames",
    base,
    "HEAD",
  )
    .split("\n")
    .filter(Boolean);
}

async function benchmarkSkipReason(
  root: string,
  base: string,
): Promise<string | null> {
  const module = pathToFileURL(
    path.join(root, "testing/performance/project.mjs"),
  ).href;
  if (!existsSync(new URL(module))) {
    return "no benchmark runner";
  }
  const { changedInputs, loadProject } = (await import(module)) as {
    loadProject: () => Promise<{ automatic: { local: boolean } } | null>;
    changedInputs: (project: unknown, base: string) => string[];
  };
  const project = await loadProject();
  if (!project) return "no benchmark registered";
  if (!project.automatic.local) return "automatic local runs are off";
  return changedInputs(project, base).length
    ? null
    : "no rendering input changed";
}

export async function planChecks({
  root,
  base,
  files,
  gitleaks,
}: {
  root: string;
  base: string;
  files: readonly string[];
  gitleaks: string;
}): Promise<Step[]> {
  const project = loadProjectCiInputs(root);
  const steps: Step[] = [];
  const job = (
    needed: boolean,
    label: string,
    commands: string[][],
    input: string,
  ) => {
    if (needed) {
      commands.forEach((command) => steps.push({ label, command }));
    } else {
      steps.push({ label, skipped: `no ${input} input changed` });
    }
  };
  const scripts = needsScriptTests(files, project);
  steps.push({
    label: "Checks",
    command: ["pnpm", "run", scripts ? "ci:checks" : "ci:checks:fast"],
  });
  if (!scripts) {
    steps.push({
      label: "Script tests",
      skipped: "no script test input changed",
    });
  }
  steps.push({
    label: "Gitleaks",
    command: [
      gitleaks,
      "git",
      "--redact",
      "--verbose",
      "--no-banner",
      `--log-opts=${base}..HEAD`,
      ".",
    ],
  });
  const appTests = needsAppTests(files, project);
  const skipBenchmark = await benchmarkSkipReason(root, base);
  // Hosted CI starts the Chrome of its runner for the app tests. Elsewhere they
  // start the Chromium of Playwright, which a new computer does not have.
  if (appTests || skipBenchmark === null) {
    steps.push({
      label: "Chromium of the app tests and the benchmark",
      command: [
        "pnpm",
        "exec",
        "playwright",
        "install",
        "--only-shell",
        "chromium",
      ],
    });
  }
  job(appTests, "App tests", [["pnpm", "run", "test:app"]], "app test");
  job(
    needsBrowserTests(files, project),
    "Browser tests",
    [
      ["pnpm", "run", "test:browser:install"],
      ["pnpm", "run", "test:browser", "--forbid-only"],
    ],
    "browser test",
  );
  job(
    needsLiveStart(files, project),
    "Live start",
    [["pnpm", "run", "test:live-start"]],
    "live start",
  );
  const label = "Rendering benchmark";
  steps.push(
    skipBenchmark === null
      ? {
          label,
          command: [
            "pnpm",
            "exec",
            "node",
            "scripts/dev/publication-performance.mjs",
          ],
        }
      : { label, skipped: skipBenchmark },
  );
  if (existsSync(path.join(root, "memex-version.json"))) {
    steps.push({
      label: "Customization checks",
      command: ["pnpm", "run", "memex:sync", "check-publish"],
    });
  }
  steps.push({
    label: "Share receptor imports",
    command: [
      "pnpm",
      "exec",
      "node",
      "scripts/checks/check-share-receptor-paths.mjs",
    ],
  });
  const { names } = await selectDistributions({ root, base });
  job(
    names.length > 0,
    "Distribution builds",
    [
      [
        "pnpm",
        "exec",
        "node",
        "scripts/ci/build-distributions.mjs",
        "--targets",
        names.join(","),
      ],
    ],
    "distribution",
  );
  const mobile = mobileReviewInputs(root, base);
  steps.push(
    mobile.length === 0
      ? {
          label: "Native mobile review",
          skipped: "no mobile app input changed",
        }
      : {
          label: "Native mobile review",
          omitted: `it needs a Mac with Xcode, an iPhone simulator and provider keys. ${mobile.length} changed file(s) can affect the mobile app, such as ${mobile[0]}. A maintainer runs \`pnpm run ci:local:project\`, which builds the app, runs its native tests and checks the store release notes`,
        },
    {
      label: "Agent review",
      omitted:
        "it needs AI accounts. A maintainer runs it with their own models after accepting the intent of the change",
    },
  );
  return steps;
}

export function gitleaksAsset(platform: string, arch: string): string {
  const name = `${platform}_${arch}`;
  if (!GITLEAKS_SHA256[name]) {
    throw new CheckError(
      `Gitleaks ${GITLEAKS_VERSION} has no release for ${platform} ${arch} here. Use macOS or Linux on arm64 or x64.`,
    );
  }
  return name;
}

/**
 * The pinned Gitleaks in `.cache/tools`. A missing one is downloaded and
 * checked against its release checksum, as the hosted job does.
 */
export function ensureGitleaks(root: string): string {
  const directory = path.join(
    root,
    ".cache/tools",
    `gitleaks-${GITLEAKS_VERSION}`,
  );
  const binary = path.join(directory, "gitleaks");
  if (!existsSync(binary)) {
    const asset = gitleaksAsset(process.platform, process.arch);
    const archive = `gitleaks_${GITLEAKS_VERSION}_${asset}.tar.gz`;
    mkdirSync(path.dirname(directory), { recursive: true });
    const download = mkdtempSync(`${directory}-download-`);
    try {
      console.log(`Downloading Gitleaks ${GITLEAKS_VERSION} for ${asset}.`);
      const fetched = spawnSync(
        "curl",
        [
          "--fail",
          "--silent",
          "--show-error",
          "--location",
          "--output",
          path.join(download, archive),
          `https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/${archive}`,
        ],
        { stdio: "inherit" },
      );
      if (fetched.error) {
        throw new CheckError(
          `curl could not start (${fetched.error.message}). Install curl.`,
        );
      }
      if (fetched.status !== 0) {
        throw new CheckError(
          `curl could not download ${archive}. Check the network.`,
        );
      }
      const digest = createHash("sha256")
        .update(readFileSync(path.join(download, archive)))
        .digest("hex");
      if (digest !== GITLEAKS_SHA256[asset]) {
        throw new CheckError(
          `${archive} has the checksum ${digest}, not ${GITLEAKS_SHA256[asset]}.`,
        );
      }
      const extracted = spawnSync(
        "tar",
        ["--extract", "--gzip", "--file", archive, "gitleaks"],
        { cwd: download, stdio: "inherit" },
      );
      if (extracted.error) {
        throw new CheckError(
          `tar could not start (${extracted.error.message}). Install tar and gzip.`,
        );
      }
      if (extracted.status !== 0) {
        throw new CheckError(`tar could not extract gitleaks from ${archive}.`);
      }
      chmodSync(path.join(download, "gitleaks"), 0o755);
      mkdirSync(directory, { recursive: true });
      renameSync(path.join(download, "gitleaks"), binary);
    } finally {
      rmSync(download, { recursive: true, force: true });
    }
  }
  const version = spawnSync(binary, ["version"], { encoding: "utf8" });
  if (version.status !== 0 || !version.stdout.includes(GITLEAKS_VERSION)) {
    throw new CheckError(
      `${binary} is not Gitleaks ${GITLEAKS_VERSION}. Delete it and run the command again.`,
    );
  }
  return binary;
}

function describe(step: Step): string {
  if ("skipped" in step) {
    return `- ${step.label}: not needed, ${step.skipped}`;
  }
  return "omitted" in step
    ? `- ${step.label}: not run here, ${step.omitted}`
    : `- ${step.label}: ${step.command.join(" ")}`;
}

function ensureClean(root: string) {
  if (git(root, "status", "--porcelain").stdout) {
    throw new CheckError(
      "Commit your changes first. The checks read the commits of the pull request.",
    );
  }
}

async function main() {
  const root = required(
    process.cwd(),
    "Run the command in a Git checkout.",
    "rev-parse",
    "--show-toplevel",
  );
  ensureClean(root);
  if (!existsSync(path.join(root, "node_modules"))) {
    throw new CheckError("Run pnpm install --frozen-lockfile first.");
  }
  const head = required(root, "HEAD has no commit.", "rev-parse", "HEAD");
  const base = resolveBase(root);
  const files = changedFiles(root, base.commit);
  if (files.length === 0) {
    throw new CheckError(`The branch changes no file after ${base.ref}.`);
  }
  const behind = Number(
    required(root, "", "rev-list", "--count", `HEAD..${base.ref}`),
  );
  if (behind > 0) {
    console.warn(
      `Warning: ${base.ref} has ${behind} commit(s) that the branch does not have. CI checks the merge with ${base.ref}. Merge it into the branch to check the same files here.`,
    );
  }
  const gitleaks = ensureGitleaks(root);
  const steps = await planChecks({
    root,
    base: base.commit,
    files,
    gitleaks,
  });
  console.log(
    `Checks of ${head.slice(0, 12)} against ${base.ref} (merge base ${base.commit.slice(0, 12)}), ${files.length} changed file(s):`,
  );
  steps.forEach((step) => console.log(describe(step)));
  for (const step of steps) {
    if (!("command" in step)) {
      continue;
    }
    const [program, ...args] = step.command;
    console.log(`\n> ${step.command.join(" ")}`);
    const result = spawnSync(program!, args, {
      cwd: root,
      stdio: "inherit",
      env: { ...process.env, MEMEX_PUBLISH_BASE: base.commit },
    });
    if (result.error || result.status !== 0) {
      throw new CheckError(
        `${step.label} failed: ${step.command.join(" ")} ${result.error ? `could not start (${result.error.message})` : `ended with ${result.signal ?? `exit code ${result.status}`}`}. The checks after it did not run.`,
      );
    }
  }
  ensureClean(root);
  if (required(root, "", "rev-parse", "HEAD") !== head) {
    throw new CheckError("HEAD changed during the checks. Run them again.");
  }
  console.log(
    `\nAll applicable checks passed at ${head.slice(0, 12)}. Hosted CI runs them again on the pull request, and a maintainer reviews it.\nA maintainer still runs:`,
  );
  steps
    .filter((step) => "omitted" in step)
    .forEach((step) => console.log(describe(step)));
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    if (!(error instanceof CheckError)) {
      throw error;
    }
    console.error(error.message);
    process.exitCode = 1;
  }
}
