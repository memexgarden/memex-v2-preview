// Some CI steps run a script before a step installs the packages, or in a job
// that installs none. Such a script fails when it or a file that it imports
// loads a package. On a computer the packages are always there, so without
// this check only CI finds the import.
//
// The check follows local composite actions (`uses: ./.github/actions/...`) as
// well as direct job steps, and checks the static imports that Node loads at
// the start. An `import()` inside a function is allowed, because it runs only
// when called.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { isBuiltin, stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { SourceTextModule } from "node:vm";

const root = process.cwd();
const WORKFLOWS = ".github/workflows";
const INSTALL = /\bpnpm (?:install|i)\b/;
const NODE_SCRIPT = /\bnode (?:--\S+ )*([\w./-]+\.[cm]?[jt]s)\b/g;
// This runner loads the registration of the project with `import()` in every
// mode, so the registration must also start without packages.
const LOADED_AT_START: Record<string, string[]> = {
  "testing/performance/check.mjs": [
    "testing/performance.project.mjs",
    "testing/performance.template.mjs",
  ],
};

interface StepBlock {
  uses?: string;
  run?: string;
  ifExpr?: string;
  withInputs: Record<string, string>;
}

interface PreinstallEntry {
  script: string;
  origin: string[];
}

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function leadingSpaces(line: string): number {
  let count = 0;
  while (count < line.length && line[count] === " ") {
    count++;
  }
  return count;
}

function readBlockScalar(
  lines: readonly string[],
  startIndex: number,
  parentIndent: number,
  inlineValue: string,
): { value: string; nextIndex: number } {
  const trimmed = inlineValue.trim();
  if (!/^[|>][-+]?\d*$/.test(trimmed)) {
    return { value: stripQuotes(trimmed), nextIndex: startIndex + 1 };
  }
  const collected: string[] = [];
  let index = startIndex + 1;
  while (index < lines.length) {
    const line = lines[index]!;
    if (line.trim() === "") {
      collected.push("");
      index++;
      continue;
    }
    if (leadingSpaces(line) <= parentIndent) {
      break;
    }
    collected.push(line.trim());
    index++;
  }
  return { value: collected.join("\n"), nextIndex: index };
}

function parseStepsFromSection(section: string): StepBlock[] {
  const lines = section.split("\n");
  const stepsLine = lines.findIndex((line) => /^ *steps:\s*$/.test(line));
  if (stepsLine === -1) {
    return [];
  }
  const stepsIndent = leadingSpaces(lines[stepsLine]!);
  const stepLines: string[] = [];
  for (let index = stepsLine + 1; index < lines.length; index++) {
    const line = lines[index]!;
    if (line.trim() === "") {
      stepLines.push(line);
      continue;
    }
    const indent = leadingSpaces(line);
    if (indent < stepsIndent) {
      break;
    }
    if (indent === stepsIndent && !line.trimStart().startsWith("-")) {
      break;
    }
    stepLines.push(line);
  }

  const firstItem = stepLines.find((line) => line.trimStart().startsWith("-"));
  if (!firstItem) {
    return [];
  }
  const itemIndent = leadingSpaces(firstItem);
  const chunks: string[][] = [];
  for (const line of stepLines) {
    if (
      line.trim() !== "" &&
      leadingSpaces(line) === itemIndent &&
      line.trimStart().startsWith("-")
    ) {
      // Replace the list dash with spaces so every key in the step aligns.
      chunks.push([
        `${" ".repeat(itemIndent + 1)}${line.slice(itemIndent + 1)}`,
      ]);
    } else if (chunks.length > 0) {
      chunks.at(-1)!.push(line);
    }
  }

  return chunks.map((chunk) => {
    const step: StepBlock = { withInputs: {} };
    const firstKey = chunk.find((line) => line.trim() !== "");
    if (!firstKey) {
      return step;
    }
    const keyIndent = leadingSpaces(firstKey);
    for (let index = 0; index < chunk.length;) {
      const line = chunk[index]!;
      if (line.trim() === "" || leadingSpaces(line) !== keyIndent) {
        index++;
        continue;
      }
      const match = /^([a-z-]+):(.*)$/.exec(line.trim());
      if (!match) {
        index++;
        continue;
      }
      const [, key, rest = ""] = match;
      if (key === "uses") {
        step.uses = stripQuotes(rest);
        index++;
      } else if (key === "if") {
        const parsed = readBlockScalar(chunk, index, keyIndent, rest);
        step.ifExpr = parsed.value;
        index = parsed.nextIndex;
      } else if (key === "run") {
        const parsed = readBlockScalar(chunk, index, keyIndent, rest);
        step.run = parsed.value;
        index = parsed.nextIndex;
      } else if (key === "with") {
        index++;
        while (index < chunk.length) {
          const entry = chunk[index]!;
          if (entry.trim() === "") {
            index++;
            continue;
          }
          if (leadingSpaces(entry) <= keyIndent) {
            break;
          }
          const kv = /^([\w-]+):\s*(.*)$/.exec(entry.trim());
          if (kv) {
            step.withInputs[kv[1]!] = stripQuotes(kv[2] ?? "");
          }
          index++;
        }
      } else {
        index++;
      }
    }
    return step;
  });
}

function parseActionDefaults(source: string): Record<string, string> {
  const defaults: Record<string, string> = {};
  const lines = source.split("\n");
  const inputsLine = lines.findIndex((line) => /^inputs:\s*$/.test(line));
  if (inputsLine === -1) {
    return defaults;
  }
  let currentInput: string | undefined;
  let inputIndent: number | undefined;
  for (let index = inputsLine + 1; index < lines.length; index++) {
    const line = lines[index]!;
    if (line.trim() === "") {
      continue;
    }
    const indent = leadingSpaces(line);
    if (indent === 0) {
      break;
    }
    if (inputIndent === undefined) {
      inputIndent = indent;
    }
    if (indent === inputIndent) {
      const match = /^([\w-]+):\s*$/.exec(line.trim());
      currentInput = match?.[1];
    } else if (currentInput && indent > inputIndent) {
      const match = /^default:\s*(.+)$/.exec(line.trim());
      if (match) {
        defaults[currentInput] = stripQuotes(match[1]!);
      }
    }
  }
  return defaults;
}

function isStepActive(
  ifExpr: string | undefined,
  inputs: Readonly<Record<string, string>>,
): boolean {
  if (!ifExpr || ifExpr.includes("||")) {
    return true;
  }
  for (const match of ifExpr.matchAll(
    /\binputs\.([\w-]+)\s*(==|!=)\s*['"]([^'"]*)['"]/g,
  )) {
    const [, name = "", op = "", expected = ""] = match;
    if (!(name in inputs)) {
      continue;
    }
    const actual = inputs[name]!;
    if (op === "==" && actual !== expected) {
      return false;
    }
    if (op === "!=" && actual === expected) {
      return false;
    }
  }
  return true;
}

function resolveLocalAction(uses: string): string | undefined {
  if (!uses.startsWith("./")) {
    return undefined;
  }
  const normalized = path.posix.normalize(uses);
  if (normalized.startsWith("..")) {
    return undefined;
  }
  for (const filename of ["action.yml", "action.yaml"]) {
    const candidate = path.posix.join(normalized, filename);
    if (existsSync(path.join(root, candidate))) {
      return candidate;
    }
  }
  return undefined;
}

function collectPreinstallSteps(
  steps: readonly StepBlock[],
  origin: readonly string[],
  inputs: Readonly<Record<string, string>>,
  visiting: ReadonlySet<string>,
): { entries: PreinstallEntry[]; installed: boolean } {
  const entries: PreinstallEntry[] = [];
  for (const step of steps) {
    if (!isStepActive(step.ifExpr, inputs)) {
      continue;
    }
    if (step.uses) {
      const actionFile = resolveLocalAction(step.uses);
      if (actionFile && !visiting.has(actionFile)) {
        const actionSource = readFileSync(
          path.join(root, actionFile),
          "utf8",
        ).replace(/^\s*#.*$/gm, "");
        const actionInputs = {
          ...parseActionDefaults(actionSource),
          ...step.withInputs,
        };
        const runsSection = actionSource.split(/^runs:/m)[1] ?? "";
        const nested = collectPreinstallSteps(
          parseStepsFromSection(runsSection),
          [...origin, actionFile],
          actionInputs,
          new Set([...visiting, actionFile]),
        );
        entries.push(...nested.entries);
        if (nested.installed) {
          return { entries, installed: true };
        }
      }
      continue;
    }
    if (!step.run) {
      continue;
    }
    const install = step.run.search(INSTALL);
    const beforeInstall =
      install === -1 ? step.run : step.run.slice(0, install);
    for (const [, script = ""] of beforeInstall.matchAll(NODE_SCRIPT)) {
      entries.push({
        script: path.posix.normalize(script),
        origin: [...origin],
      });
    }
    if (install !== -1) {
      return { entries, installed: true };
    }
  }
  return { entries, installed: false };
}

function scriptsBeforeInstall(
  workflowPath: string,
  workflow: string,
): PreinstallEntry[] {
  const text = workflow.replace(/^\s*#.*$/gm, "");
  const section = text.split(/^jobs:/m)[1] ?? "";
  // The first job sets the indentation of all jobs.
  const indent = section.match(/^ +(?=\S)/m)?.[0] ?? "";
  const jobs = section.split(new RegExp(`^${indent}(?=[\\w-]+:)`, "m"));
  return jobs.flatMap(
    (job) =>
      collectPreinstallSteps(
        parseStepsFromSection(job),
        [workflowPath],
        {},
        new Set(),
      ).entries,
  );
}

function staticImports(file: string): string[] {
  const source = readFileSync(path.join(root, file), "utf8");
  return new SourceTextModule(
    /\.[cm]?ts$/.test(file) ? stripTypeScriptTypes(source) : source,
  ).moduleRequests.map(({ specifier }) => specifier);
}

const workflows = existsSync(path.join(root, WORKFLOWS))
  ? readdirSync(path.join(root, WORKFLOWS)).filter((file) =>
      /\.ya?ml$/.test(file),
    )
  : [];
const problems: string[] = [];
// The value is the chain of imports from the workflow to the file.
const chains = new Map<string, string[]>();
for (const workflow of workflows.toSorted()) {
  const workflowPath = `${WORKFLOWS}/${workflow}`;
  const source = readFileSync(path.join(root, workflowPath), "utf8");
  for (const { script, origin } of scriptsBeforeInstall(workflowPath, source)) {
    for (const file of [script, ...(LOADED_AT_START[script] ?? [])]) {
      if (existsSync(path.join(root, file)) && !chains.has(file)) {
        chains.set(file, [...origin, file]);
      }
    }
  }
}
// A Map also visits the entries that the loop adds.
for (const [file, chain] of chains) {
  if (!/\.[cm]?[jt]s$/.test(file)) {
    continue;
  }
  for (const specifier of staticImports(file)) {
    if (isBuiltin(specifier)) {
      continue;
    }
    if (!specifier.startsWith(".")) {
      problems.push(`  ${[...chain, specifier].join(" -> ")}`);
      continue;
    }
    const target = path.posix.join(path.posix.dirname(file), specifier);
    if (!chains.has(target)) {
      chains.set(target, [...chain, target]);
    }
  }
}

if (problems.length > 0) {
  console.error(
    `CI runs these scripts before it installs packages, but they import a package at the start:\n${problems.join("\n")}\nUse a Node built-in, load the package with import() where it is needed, or run the step after the install.`,
  );
  process.exit(1);
}
