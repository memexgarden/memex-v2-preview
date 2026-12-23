// Some CI steps run a script before a step installs the packages, or in a job
// that installs none. Such a script fails when it or a file that it imports
// loads a package. On a computer the packages are always there, so without
// this check only CI finds the import.
//
// The check follows the static imports that Node loads at the start. An
// `import()` inside a function is allowed, because it runs only when called.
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

function scriptsBeforeInstall(workflow: string): string[] {
  const text = workflow.replace(/^\s*#.*$/gm, "");
  const section = text.split(/^jobs:/m)[1] ?? "";
  // The first job sets the indentation of all jobs.
  const indent = section.match(/^ +(?=\S)/m)?.[0] ?? "";
  const jobs = section.split(new RegExp(`^${indent}(?=[\\w-]+:)`, "m"));
  return jobs.flatMap((job) => {
    const install = job.search(INSTALL);
    return [
      ...job
        .slice(0, install === -1 ? undefined : install)
        .matchAll(NODE_SCRIPT),
    ].map(([, script = ""]) => path.posix.normalize(script));
  });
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
// The value is the chain of imports from the script to the file.
const chains = new Map<string, string[]>();
for (const workflow of workflows.toSorted()) {
  const source = readFileSync(path.join(root, WORKFLOWS, workflow), "utf8");
  for (const script of scriptsBeforeInstall(source)) {
    for (const file of [script, ...(LOADED_AT_START[script] ?? [])]) {
      if (existsSync(path.join(root, file)) && !chains.has(file)) {
        chains.set(file, [`${WORKFLOWS}/${workflow}`, file]);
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
