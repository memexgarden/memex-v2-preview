// Modes:
// - no flag: the automatic local check (`ci:local:project`).
// - --plan-hosted: tells the hosted job whether to install and run.
// - --hosted: the automatic hosted check.
// - --fresh: a manual run (`benchmark`).
// - --update: a manual run that writes the baseline (`benchmark:update`).
import { randomUUID } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { execFileSync } from "node:child_process";
import {
  baseRef,
  changedInputs,
  inputKey,
  loadProject,
  registrations,
} from "./project.mjs";
import {
  compared,
  compatibility,
  incompatible,
  regressions,
  summarize,
} from "./report.mjs";
import { measure } from "./run.mjs";

const cache = resolve(".cache/render-benchmark");
const evidence = join(cache, "passed.json");
const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const write = (file, value) =>
  writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
const log = (text) => process.stdout.write("[render-benchmark] " + text + "\n");
const flagsOf = (args) =>
  ["--plan-hosted", "--hosted", "--fresh", "--update"].filter((flag) =>
    args.includes(flag),
  );

function output(run) {
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, "run=" + run + "\n");
  }
}

function print({ summary, flags, project }) {
  const counted = compared(summary, project);
  for (const [metric, { median, min, max }] of Object.entries(summary)) {
    log(
      (metric in counted ? "" : "diagnostic ") +
        metric +
        " " +
        median.toFixed(1) +
        " [" +
        min.toFixed(1) +
        ", " +
        max.toFixed(1) +
        "]",
    );
  }
  for (const flag of flags) {
    log("REVIEW " + JSON.stringify(flag));
  }
}

// Returns false when an automatic mode has nothing to check.
function selected({ project, hosted }) {
  if (!project) {
    log("No " + registrations[0] + ". This project has no performance checks.");
    return false;
  }
  if (!project.automatic[hosted ? "hosted" : "local"]) {
    log(
      "Automatic " +
        (hosted ? "hosted" : "local") +
        " runs are off in " +
        project.files.registration +
        ".",
    );
    return false;
  }
  if (process.env.RENDER_BENCHMARK === "skip") {
    if (!process.env.RENDER_SKIP_REASON?.trim()) {
      throw new Error("Set RENDER_SKIP_REASON");
    }
    log("SKIPPED: " + process.env.RENDER_SKIP_REASON + ". No pass recorded.");
    return false;
  }
  const base = baseRef();
  const changed = changedInputs(project, base);
  if (!changed.length) {
    log("No rendering input changed since " + base + ".");
    return false;
  }
  log(
    changed.length +
      " rendering inputs changed since " +
      base +
      ": " +
      changed.slice(0, 5).join(", ") +
      (changed.length > 5 ? ", ..." : ""),
  );
  return true;
}

function readBaseline({ project }) {
  const baselineFile = project.files.baseline;
  if (!existsSync(baselineFile)) {
    throw new Error(
      "Missing " +
        baselineFile +
        ". Run `pnpm run benchmark:update`, review the counts and commit the file.",
    );
  }
  const baseline = read(baselineFile);
  const fields = incompatible(baseline, compatibility(project, null)).filter(
    (field) => field !== "browser",
  );
  if (fields.length) {
    throw new Error(
      baselineFile +
        " has another " +
        fields.join(", ") +
        ". Run `pnpm run benchmark:update` after review and commit the file.",
    );
  }
  return baseline;
}

async function main() {
  const args = process.argv.slice(2);
  const modes = flagsOf(args);
  if (modes.length > 1 || args.length !== modes.length) {
    throw new Error(
      "Use at most one of --plan-hosted, --hosted, --fresh, --update",
    );
  }
  const mode = modes[0] ?? "--local";
  const project = await loadProject();
  if (mode === "--fresh" || mode === "--update") {
    if (!project) {
      throw new Error("No " + registrations[0] + ". Register a journey first.");
    }
  } else {
    const run = selected({ project, hosted: mode !== "--local" });
    output(run);
    if (!run || mode === "--plan-hosted") {
      return;
    }
  }
  const baseline = mode === "--update" ? null : readBaseline({ project });
  const key = inputKey(project);
  if (mode === "--local" && existsSync(evidence)) {
    const prior = read(evidence);
    if (prior.key === key && prior.passed === true) {
      print({ summary: prior.summary, flags: prior.flags, project });
      log("Reusing the pass of run " + prior.runId + " from " + evidence);
      return;
    }
  }
  mkdirSync(cache, { recursive: true });
  rmSync(evidence, { force: true });

  const runId = randomUUID();
  const head = execFileSync("git", ["rev-parse", "HEAD"]).toString().trim();
  log("Measuring " + head + " (run " + runId + ")");
  const samples = [];
  const browser = await measure(project, (sample) => samples.push(sample));
  if (!browser || inputKey(project) !== key) {
    throw new Error(
      "Missing browser version or benchmark inputs changed during run",
    );
  }
  const summary = summarize(samples);
  const current = compatibility(project, browser);
  const baselineFile = project.files.baseline;
  let flags = [];
  if (baseline) {
    const fields = incompatible(baseline, current);
    if (fields.length) {
      throw new Error(
        baselineFile +
          " has another " +
          fields.join(", ") +
          ". Run `pnpm run benchmark:update` after review and commit the file.",
      );
    }
    flags = regressions(summary, baseline, project);
  } else {
    write(baselineFile, {
      compatibility: current,
      recorded: { head, platform: process.platform + "-" + process.arch },
      medians: compared(summary, project),
    });
    log("Wrote " + baselineFile + ". Review the counts and commit the file.");
  }
  write(evidence, {
    runId,
    head,
    key: inputKey(project),
    runner: mode === "--hosted" ? "hosted" : "local",
    compatibility: current,
    summary,
    flags,
    samples,
    passed: true,
  });
  print({ summary, flags, project });
  log(
    "PASS " +
      flags.length +
      " review flags. Five runs per width, median [min, max]. Evidence: " +
      evidence,
  );
}
await main();
