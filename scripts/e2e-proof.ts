import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Report } from "e2e";
import { assertionFailedAt, assertionPassedAt } from "./e2e-results.ts";
import { execute } from "./e2e-process.ts";

const args = process.argv.slice(2).filter((argument) => argument !== "--");
if (
  args.length !== 6 ||
  args[0] !== "--base" ||
  args[2] !== "--scenario" ||
  args[4] !== "--assertion-line"
) {
  throw new Error(
    "Use --base <commit> --scenario <file.e2e.ts> --assertion-line <line>.",
  );
}
const [baseInput, scenarioInput, lineInput] = [args[1]!, args[3]!, args[5]!];
if (!/^[0-9a-f]{40}$/.test(baseInput)) {
  throw new Error(
    "The historical base must be a full 40-character commit SHA.",
  );
}
const root = process.cwd();
const scenario = path
  .relative(root, path.resolve(root, scenarioInput))
  .split(path.sep)
  .join("/");
const line = Number(lineInput);
if (
  !/^testing\/e2e\/scenarios\/.+\.e2e\.ts$/.test(scenario) ||
  !Number.isInteger(line) ||
  line < 1
) {
  throw new Error(
    "Select an existing scenario and its failing assertion line.",
  );
}
await readFile(scenario);
const base = execFileSync(
  "git",
  ["rev-parse", "--verify", `${baseInput}^{commit}`],
  { encoding: "utf8" },
).trim();
const head = execFileSync("git", ["rev-parse", "HEAD"], {
  encoding: "utf8",
}).trim();
const controller = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => controller.abort(new Error(signal)));
}
const workspaceRoot = path.join(root, "testing/e2e/.proof");
await mkdir(workspaceRoot, { recursive: true });
const workspace = await mkdtemp(path.join(workspaceRoot, "run-"));
const appRoot = path.join(workspace, "base");
const output = path.join("testing/e2e/.artifacts", path.basename(workspace));
await mkdir(appRoot);
await mkdir(output, { recursive: true });
let verdict = "blocked";
try {
  const archive = path.join(workspace, "base.tar");
  execFileSync("git", ["archive", "--format=tar", "--output", archive, base]);
  execFileSync("tar", ["-xf", archive, "-C", appRoot]);
  const installed = await execute({
    args: ["install", "--frozen-lockfile", "--ignore-scripts"],
    cwd: appRoot,
    signal: controller.signal,
  });
  if (installed !== 0) {
    throw new Error("Base dependency installation failed.");
  }
  const reports: Report[] = [];
  const exits: number[] = [];
  for (const [name, revision, application] of [
    ["base", base, appRoot],
    ["head", head, root],
  ]) {
    const directory = path.join(output, name!);
    exits.push(
      await execute({
        args: ["exec", "node", "scripts/e2e-run.ts", scenario],
        cwd: root,
        env: {
          ...process.env,
          E2E_APP_ROOT: application!,
          E2E_BUILT_REVISION: revision!,
          E2E_OUTPUT: directory,
        },
        signal: controller.signal,
      }),
    );
    reports.push(
      JSON.parse(
        await readFile(path.join(directory, "report.json"), "utf8"),
      ) as Report,
    );
  }
  if (exits[0] === 0 || !assertionFailedAt(reports[0]!.run, scenario, line)) {
    throw new Error(
      "Base did not fail at the specified assertion. Proof is blocked.",
    );
  }
  if (exits[1] !== 0 || !assertionPassedAt(reports[1]!.run, scenario, line)) {
    throw new Error(
      "Head did not pass the specified assertion. Proof is blocked.",
    );
  }
  verdict = "proved";
} finally {
  await writeFile(
    path.join(output, "proof.json"),
    `${JSON.stringify({ base, head, scenario, line, verdict }, null, 2)}\n`,
  );
  await rm(workspace, { recursive: true, force: true });
}
console.log(`Regression proof: ${verdict}. Evidence: ${output}`);
