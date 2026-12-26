import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  baseRef,
  changedInputs,
  inputKey,
  loadProject,
} from "../../testing/performance/project.mjs";
import { compared } from "../../testing/performance/report.mjs";
import { withMachineLock } from "./machine-lock.mjs";

const devSlot = join(import.meta.dirname, "../dev-slot.ts");
const cache = ".cache/render-benchmark";
const passes = join(cache, "passes.json");
const evidence = join(cache, "passed.json");
const mode = process.env.RENDER_BENCHMARK;
const log = (line) => process.stdout.write(`[render-benchmark] ${line}\n`);
const commit = (ref) =>
  execFileSync("git", ["rev-parse", "--verify", `${ref}^{commit}`], {
    encoding: "utf8",
  }).trim();

function inputs(project, base) {
  return { base: commit(base), head: commit("HEAD"), key: inputKey(project) };
}

function valid(pass, current, runner) {
  return (
    pass?.passed === true &&
    pass.runner === runner &&
    pass.key === current.key &&
    pass.runId &&
    Array.isArray(pass.flags) &&
    pass.summary &&
    Object.keys(pass.summary).length > 0 &&
    Object.values(pass.summary).every(
      (row) => row && [row.median, row.min, row.max].every(Number.isFinite),
    )
  );
}

function replay(project, pass, source) {
  log(`Reusing ${source} (run ${pass.runId}).`);
  const counted = compared(pass.summary, project);
  for (const [metric, { median, min, max }] of Object.entries(pass.summary)) {
    const prefix = metric in counted ? "" : "diagnostic ";
    log(
      `${prefix}${metric} ${median.toFixed(1)} [${min.toFixed(1)}, ${max.toFixed(1)}]`,
    );
  }
  for (const flag of pass.flags) log("REVIEW " + JSON.stringify(flag));
  log(
    `PASS ${pass.flags.length} review flags. Five runs per width, median [min, max].`,
  );
}

function readPasses() {
  try {
    const entries = JSON.parse(readFileSync(passes, "utf8"));
    if (Array.isArray(entries)) return entries;
  } catch (error) {
    if (error.code === "ENOENT") return [];
    if (!(error instanceof SyntaxError)) throw error;
  }
  log("Ignoring invalid local pass cache.");
  return [];
}

function save(entries) {
  mkdirSync(cache, { recursive: true });
  const temp = `${passes}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(entries.slice(0, 10)));
  renameSync(temp, passes);
}

function matches(pass, current) {
  return (
    pass?.base === current.base &&
    pass.head === current.head &&
    pass.key === current.key
  );
}

function reuseLocal(project, current, entries) {
  if (mode === "fresh") return false;
  const pass = entries.find((entry) => matches(entry, current));
  if (!valid(pass, current, "local")) return false;
  replay(project, pass, "local rendering pass");
  return true;
}

function gh(...args) {
  return execFileSync("gh", args, {
    encoding: "utf8",
    timeout: 15_000,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

// A successful composite action also covers the "nothing to measure" case.
// Require the actual hosted result, including the hash of the tested merge.
function draftPass(current) {
  const pr = JSON.parse(
    gh("pr", "view", "--json", "number,state,headRefOid,isCrossRepository,url"),
  );
  if (
    pr.state !== "OPEN" ||
    pr.isCrossRepository ||
    pr.headRefOid !== current.head
  )
    return;
  const actions = "repos/{owner}/{repo}/actions";
  const { workflow_runs } = JSON.parse(
    gh(
      "api",
      `${actions}/workflows/ci.yml/runs?event=pull_request&head_sha=${current.head}&per_page=100`,
    ),
  );
  const latest = workflow_runs
    .filter(
      (run) =>
        run.head_sha === current.head &&
        run.display_title !== "Ignored label" &&
        run.pull_requests.some((pull) => pull.number === pr.number),
    )
    .sort((a, b) => b.run_number - a.run_number)[0];
  if (latest?.display_title !== "Draft CI" || latest.event !== "pull_request")
    return;
  const url = pr.url.replace(/\/pull\/\d+$/, "/actions/runs/" + latest.id);
  if (latest.html_url !== url) return;
  const { jobs } = JSON.parse(
    gh("api", `${actions}/runs/${latest.id}/jobs?filter=latest&per_page=100`),
  );
  const job = jobs.find((entry) => entry.name === "Rendering benchmark");
  if (
    job?.status !== "completed" ||
    job.conclusion !== "success" ||
    job.head_sha !== current.head ||
    !job.labels.some((label) => label.startsWith("ubuntu-"))
  )
    return;
  const dir = mkdtempSync(join(tmpdir(), "render-evidence-"));
  try {
    gh(
      "run",
      "download",
      String(latest.id),
      "--name",
      `render-benchmark-${current.head}`,
      "--dir",
      dir,
    );
    const pass = JSON.parse(readFileSync(join(dir, "passed.json"), "utf8"));
    if (valid(pass, current, "hosted")) return { url, pass };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function measure() {
  const child = spawn(
    process.execPath,
    [devSlot, "bench", "--", process.execPath, "testing/performance/check.mjs", "--fresh"],
    {
      stdio: "inherit",
    },
  );
  const forward = (signal) => child.kill(signal);
  process.on("SIGINT", forward);
  process.on("SIGTERM", forward);
  try {
    const [code, signal] = await once(child, "close");
    if (code !== 0)
      throw new Error(`Rendering benchmark failed (${signal ?? code}).`);
  } finally {
    process.off("SIGINT", forward);
    process.off("SIGTERM", forward);
  }
}

async function main() {
  const project = await loadProject();
  if (mode === "skip") {
    const reason = process.env.RENDER_SKIP_REASON?.trim();
    if (!reason) throw new Error("Set RENDER_SKIP_REASON");
    return log(`SKIPPED: ${reason}. No pass recorded.`);
  }
  if (!project) {
    if (mode === "fresh" || mode === "ci")
      throw new Error("No benchmark registered.");
    return log("No benchmark registered.");
  }
  const automatic = mode !== "fresh" && mode !== "ci";
  if (automatic && !project.automatic.local) {
    return log(
      `Automatic local runs are off in ${project.files.registration}.`,
    );
  }
  const base = process.env.MEMEX_PUBLISH_BASE || baseRef();
  if (automatic && !changedInputs(project, base).length) {
    return log(`No rendering input changed since ${base}.`);
  }

  const before = inputs(project, base);
  if (mode !== "ci" && reuseLocal(project, before, readPasses())) return;
  if (
    mode === "ci" ||
    (automatic &&
      project.automatic.hosted &&
      process.platform === "darwin" &&
      process.env.npm_lifecycle_event === "ci:local:project")
  ) {
    let result;
    try {
      result = draftPass(before);
    } catch (error) {
      log(`Could not read Draft CI evidence (${error.code ?? error.name}).`);
    }
    if (result && matches(before, inputs(project, base))) {
      return replay(
        project,
        result.pass,
        `Linux Draft CI rendering pass from ${result.url}`,
      );
    }
    if (mode === "ci")
      throw new Error(
        "No verified Linux Draft CI rendering pass for these inputs.",
      );
    log("No verified Draft CI rendering pass. Measuring locally.");
  }

  await withMachineLock("ci-local-project", async () => {
    // Another caller may have finished, or inputs may have changed in the queue.
    const current = inputs(project, base);
    const entries = readPasses();
    if (reuseLocal(project, current, entries)) return;
    const remaining = entries.filter((entry) => !matches(entry, current));
    if (remaining.length !== entries.length) save(remaining);
    rmSync(evidence, { force: true });
    await measure();
    const pass = JSON.parse(readFileSync(evidence, "utf8"));
    if (
      !valid(pass, current, "local") ||
      pass.head !== current.head ||
      !matches(current, inputs(project, base))
    ) {
      throw new Error(
        "Rendering evidence is missing or inputs changed during the run.",
      );
    }
    const { runId, flags, summary } = pass;
    save([
      { ...current, passed: true, runner: "local", runId, flags, summary },
      ...remaining,
    ]);
  });
}

await main();
