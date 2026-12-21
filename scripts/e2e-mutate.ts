import { readFile, realpath, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Report } from "e2e";
import { assertionFailedAt, classifyReport } from "./e2e-results.ts";
import { execute } from "./e2e-process.ts";
import { mutateAssertion } from "./e2e-mutation.ts";

const args = process.argv.slice(2).filter((argument) => argument !== "--");
if (args.length !== 5 || args[1] !== "--find" || args[3] !== "--replace") {
  throw new Error(
    "Give <scenario.e2e.ts> --find <valued matcher call> --replace <same matcher with wrong expectation>.",
  );
}
const root = process.cwd();
const scenario = path
  .relative(root, await realpath(path.resolve(root, args[0]!)))
  .split(path.sep)
  .join("/");
if (!/^testing\/e2e\/scenarios\/.+\.e2e\.ts$/.test(scenario)) {
  throw new Error("Select a scenario inside testing/e2e/scenarios.");
}
const source = await readFile(scenario, "utf8");
const expected = args[2]!;
const replacement = args[4]!;
const mutation = mutateAssertion(source, expected, replacement);
const copy = scenario.replace(/\.e2e\.ts$/, ".mutated.e2e.ts");
const controller = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => controller.abort(new Error(signal)));
}
const output = "testing/e2e/.artifacts/mutation";
const executeScenario = async (file: string, name: string) => {
  const directory = path.join(output, name);
  const code = await execute({
    args: ["exec", "node", "scripts/e2e-run.ts", file],
    cwd: root,
    env: { ...process.env, E2E_OUTPUT: directory },
    signal: controller.signal,
  });
  const report = JSON.parse(
    await readFile(path.join(directory, "report.json"), "utf8"),
  ) as Report;
  return {
    code,
    classification: classifyReport(report.run),
    report: report.run,
  };
};
const original = await executeScenario(scenario, "original");
if (original.code !== 0 || original.classification !== "passed") {
  throw new Error("Original scenario must pass before mutation.");
}
await writeFile(copy, mutation.source, { flag: "wx" });
try {
  const changed = await executeScenario(copy, "changed");
  if (
    changed.code === 0 ||
    !assertionFailedAt(changed.report, copy, mutation.line)
  ) {
    throw new Error(
      `Mutation did not produce an assertion failure: ${changed.classification}`,
    );
  }
  console.log(`Assertion mutation detected. Evidence: ${output}`);
} finally {
  await unlink(copy);
}
