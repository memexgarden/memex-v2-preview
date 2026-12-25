// Reads the reports of the steps of run-full.mjs.
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const rel = (p) => path.relative(repoRoot, p);

export const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
};

export function e2eReport(dir) {
  const run = readJson(path.join(repoRoot, dir, "report.json"))?.run;
  if (!run?.summary) return undefined;
  const s = run.summary;
  return {
    passed: s.passed + (s.flaky ?? 0),
    failed: s.failed + (s.interrupted ?? 0),
    skipped: s.skipped,
    summary: `${dir}/summary.md`,
  };
}
export function vitestReport(file) {
  const r = readJson(file);
  if (!r) return undefined;
  return {
    passed: r.numPassedTests,
    failed: r.numFailedTests,
    skipped: r.numPendingTests + (r.numTodoTests ?? 0),
    summary: rel(file),
  };
}
export function nodeTestReport(log) {
  const text = existsSync(log) ? readFileSync(log, "utf8") : "";
  const n = (k) =>
    Number(
      new RegExp(`^ℹ ${k} (\\d+)`, "m").exec(text)?.[1] ??
        new RegExp(`^# ${k} (\\d+)`, "m").exec(text)?.[1] ??
        NaN,
    );
  if (Number.isNaN(n("pass"))) return undefined;
  return {
    passed: n("pass"),
    failed: n("fail"),
    skipped: n("skipped") + (n("todo") || 0),
    summary: rel(log),
  };
}
export function sumReports(dirs) {
  const parts = dirs.map(e2eReport);
  if (parts.some((p) => !p)) return undefined;
  return {
    passed: parts.reduce((a, p) => a + p.passed, 0),
    failed: parts.reduce((a, p) => a + p.failed, 0),
    skipped: parts.reduce((a, p) => a + p.skipped, 0),
    summary:
      dirs.length === 1
        ? parts[0].summary
        : `${dirs[0].replace(/-[^-/]+$/, "")}-*/summary.md (${dirs.length})`,
  };
}
// A stale report from an earlier run must not count for this one.
export const clearReports = (dirs) =>
  dirs.forEach((dir) =>
    rmSync(path.join(repoRoot, dir, "report.json"), { force: true }),
  );
