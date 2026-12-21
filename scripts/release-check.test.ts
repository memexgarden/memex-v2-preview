// Run with pnpm run test:scripts. A wrong order or a step that the report
// leaves out lets a release go out with a step not done.
import assert from "node:assert/strict";
import test from "node:test";
import { releaseReport } from "./release-check.ts";
import type { Issue, StepCommits } from "./release-check.ts";

const step = (
  id: string,
  created: string,
  extra: Partial<Issue> = {},
): Issue => ({
  id,
  title: `Step ${id}`,
  status: "open",
  issue_type: "task",
  created_at: created,
  labels: ["release-step"],
  ...extra,
});
const blocks = (...ids: string[]) =>
  ids.map((id) => ({ depends_on_id: id, type: "blocks" }));
const milestone: Issue = {
  id: "m",
  title: "Next release",
  status: "open",
  issue_type: "milestone",
  labels: ["release:next"],
  dependencies: blocks("web", "backend", "gate"),
};
const none: StepCommits = { onRef: [], elsewhere: false };

test("lists the steps in dependency order and fails while one is open", () => {
  const report = releaseReport({
    ref: "HEAD",
    commitsOf: () => none,
    issues: [
      milestone,
      step("web", "2026-01-01", { dependencies: blocks("backend", "g1") }),
      step("backend", "2026-01-02", { labels: ["release-step", "step:env"] }),
      step("g1", "2026-01-01", { issue_type: "gate", labels: [] }),
    ],
  });
  const text = report.lines.join("\n");
  assert.ok(text.indexOf("backend") < text.indexOf("Step web"));
  assert.match(text, /Do after backend\./);
  assert.match(text, /resolve the gate g1/);
  assert.match(text, /\[env\]/);
  assert.equal(report.required, 2);
});

test("leaves out a step whose change is only on another branch", () => {
  const report = releaseReport({
    ref: "origin/main",
    commitsOf: (id) =>
      id === "web"
        ? { onRef: [], elsewhere: true }
        : { onRef: ["abc"], elsewhere: false },
    issues: [
      milestone,
      step("web", "2026-01-01"),
      step("backend", "2026-01-02"),
    ],
  });
  assert.equal(report.required, 1);
  assert.match(report.lines.join("\n"), /Not needed yet[^]*- web Step web/);
});

test("reports a labeled step without a milestone, and fails", () => {
  const report = releaseReport({
    ref: "HEAD",
    commitsOf: () => none,
    issues: [step("web", "2026-01-01")],
  });
  assert.match(report.lines[0] ?? "", /No open milestone/);
  assert.equal(report.required, 1);
});

test("passes when no step is open", () => {
  const report = releaseReport({
    ref: "HEAD",
    commitsOf: () => none,
    issues: [{ ...milestone, dependencies: blocks("closed-step") }],
  });
  assert.equal(report.required, 0);
});
