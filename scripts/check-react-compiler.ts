// React Compiler skips a component or a hook that it cannot compile. A
// skipped component renders its whole subtree again on each render, and a
// read that is stale under the compiler stays hidden. The frontend build sets
// `panicThreshold: "all_errors"`, so a compile error stops the build. But the
// build does not see a function that `"use no memo"` turns off, a file that
// no page imports yet, or a project that relaxes the threshold. This check
// runs the compiler over each source file as the build does, and fails for
// each skipped function that `baselines/react-compiler.json` does not list.
// `--update` writes the baseline again.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

interface Location {
  start: { line: number; column: number };
}

interface CompilerEvent {
  kind: string;
  fnLoc?: Location | null;
  fnName?: string | null;
  reason?: string;
  loc?: Location | null;
  detail?: {
    reason?: string;
    loc?: Location | null;
    options?: {
      reason?: string;
      loc?: Location | null;
      details?: { loc?: Location | null }[];
    };
  };
}

interface FunctionPath {
  node: {
    id?: { name?: string } | null;
    key?: { name?: string; value?: string } | null;
    loc?: Location | null;
    body: { loc?: Location | null };
  };
  parentPath: FunctionPath | null;
  isVariableDeclarator(): boolean;
  isExportDefaultDeclaration(): boolean;
  isAssignmentExpression(): boolean;
  isObjectProperty(): boolean;
  isClassProperty(): boolean;
  isCallExpression(): boolean;
  isTSAsExpression(): boolean;
  get(key: string): { toString(): string };
}

interface Babel {
  transformSync(code: string, options: object): unknown;
}

const root = fileURLToPath(new URL("..", import.meta.url));
const BASELINE = path.join(root, "scripts/baselines/react-compiler.json");
const SOURCE_ROOTS = ["client/src", "common/src"];
// The code filter of `reactCompilerPreset` in @vitejs/plugin-react: the
// build compiles only a file that matches it.
const CODE_FILTER = /forwardRef|memo|\b(?:[A-Z]|use[A-Z0-9])/;

// The packages that the frontend build loads: Babel from
// @rolldown/plugin-babel, and the compiler from @vitejs/plugin-react.
const frontendRequire = createRequire(path.join(root, "client/package.json"));
const babel = createRequire(frontendRequire.resolve("@rolldown/plugin-babel"))(
  "@babel/core",
) as Babel;
const compilerPlugin = createRequire(
  frontendRequire.resolve("@vitejs/plugin-react"),
).resolve("babel-plugin-react-compiler");

function sourceFiles(): string[] {
  return execFileSync(
    "git",
    [
      "ls-files",
      "--cached",
      "--others",
      "--exclude-standard",
      ...SOURCE_ROOTS.flatMap((source) => [
        `${source}/**/*.ts`,
        `${source}/**/*.tsx`,
      ]),
    ],
    { cwd: root, encoding: "utf8", maxBuffer: 1 << 26 },
  )
    .split("\n")
    .filter(
      (file) =>
        file &&
        !file.endsWith(".d.ts") &&
        !/\.(?:test|spec)\./.test(file) &&
        existsSync(path.join(root, file)),
    )
    .toSorted();
}

const locationKey = (location: Location | null | undefined) =>
  location ? `${location.start.line}:${location.start.column}` : null;

function nameOfFunction(functionPath: FunctionPath): string {
  const { node } = functionPath;
  if (node.id?.name) {
    return node.id.name;
  }
  if (node.key) {
    return node.key.name ?? node.key.value ?? "anonymous";
  }
  let current = functionPath;
  while (current.parentPath) {
    const parent = current.parentPath;
    if (parent.isVariableDeclarator()) {
      return (
        (parent.node as { id?: { name?: string } }).id?.name ?? "anonymous"
      );
    }
    if (parent.isExportDefaultDeclaration()) {
      return "default";
    }
    if (parent.isAssignmentExpression()) {
      return parent.get("left").toString();
    }
    if (parent.isObjectProperty() || parent.isClassProperty()) {
      const { key } = parent.node as {
        key?: { name?: string; value?: string };
      };
      return key?.name ?? key?.value ?? "anonymous";
    }
    if (!parent.isCallExpression() && !parent.isTSAsExpression()) {
      break;
    }
    current = parent;
  }
  return "anonymous";
}

// Babel runs `pre` before the visitors, so the names come from the source
// before the compiler changes it.
const collectNames = (names: Map<string | null, string>) => () => ({
  pre(file: { path: { traverse(visitors: object): void } }) {
    file.path.traverse({
      Function(functionPath: FunctionPath) {
        const name = nameOfFunction(functionPath);
        names.set(locationKey(functionPath.node.loc), name);
        names.set(locationKey(functionPath.node.body.loc), name);
      },
    });
  },
});

function reasonOf(event: CompilerEvent): string {
  if (event.kind === "CompileSkip") {
    // The compiler 1.0.0 prints the directive node as `[object Object]`.
    return (event.reason ?? "Skipped").replace(
      "'[object Object]' directive",
      "an opt-out directive such as 'use no memo'",
    );
  }
  if (event.kind === "PipelineError") {
    return "Pipeline error";
  }
  const { detail } = event;
  return String(detail?.reason ?? detail?.options?.reason ?? event.kind)
    .replaceAll(/\s+/g, " ")
    .trim();
}

function stopLineOf(event: CompilerEvent): number | null {
  const { detail } = event;
  const location =
    event.loc ??
    detail?.loc ??
    detail?.options?.loc ??
    detail?.options?.details?.find((item) => item.loc)?.loc;
  return location?.start.line ?? event.fnLoc?.start.line ?? null;
}

const RESULT_KINDS = new Set([
  "CompileSuccess",
  "CompileError",
  "PipelineError",
  "CompileSkip",
]);

function analyze(file: string) {
  const filename = path.join(root, file);
  const code = readFileSync(filename, "utf8");
  if (!CODE_FILTER.test(code)) {
    return { compiled: 0, skipped: [] };
  }
  const events: CompilerEvent[] = [];
  const names = new Map<string | null, string>();
  babel.transformSync(code, {
    filename,
    babelrc: false,
    configFile: false,
    code: false,
    ast: false,
    parserOpts: {
      sourceType: "module",
      plugins: file.endsWith(".tsx") ? ["typescript", "jsx"] : ["typescript"],
    },
    plugins: [collectNames(names)],
    presets: [
      () => ({
        plugins: [
          [
            compilerPlugin,
            {
              logger: {
                logEvent: (_filename: string, event: CompilerEvent) =>
                  events.push(event),
              },
            },
          ],
        ],
      }),
    ],
  });

  // The compiler logs one CompileError for each problem in a function. The
  // first is the reason that it stopped. An event without `fnLoc` comes from
  // a check that does not stop the compilation.
  const functions = new Map<
    string,
    {
      kind: string;
      line: number;
      column: number;
      name: string;
      reason: string;
      stopLine: number | null;
    }
  >();
  for (const event of events) {
    const key = locationKey(event.fnLoc);
    if (
      !key ||
      !event.fnLoc ||
      functions.has(key) ||
      !RESULT_KINDS.has(event.kind)
    ) {
      continue;
    }
    functions.set(key, {
      kind: event.kind,
      line: event.fnLoc.start.line,
      column: event.fnLoc.start.column,
      name: names.get(key) ?? event.fnName ?? "anonymous",
      reason: reasonOf(event),
      stopLine: stopLineOf(event),
    });
  }

  // A file can have two functions with the same name. Number them in source
  // order, so that the key does not depend on line numbers.
  const counts = new Map<string, number>();
  let compiled = 0;
  const skipped: { key: string; stopLine: number | null }[] = [];
  for (const result of [...functions.values()].toSorted(
    (a, b) => a.line - b.line || a.column - b.column,
  )) {
    const count = (counts.get(result.name) ?? 0) + 1;
    counts.set(result.name, count);
    if (result.kind === "CompileSuccess") {
      compiled += 1;
      continue;
    }
    const name = count === 1 ? result.name : `${result.name}#${count}`;
    skipped.push({
      key: `${file} › ${name} — ${result.reason}`,
      stopLine: result.stopLine,
    });
  }
  return { compiled, skipped };
}

const started = Date.now();
const files = sourceFiles();
let compiled = 0;
const skipped = new Map<string, number | null>();
const failures: string[] = [];
for (const file of files) {
  try {
    const result = analyze(file);
    compiled += result.compiled;
    for (const { key, stopLine } of result.skipped) {
      skipped.set(key, stopLine);
    }
  } catch (error) {
    failures.push(`${file}: ${String(error).split("\n")[0]}`);
  }
}
if (failures.length > 0) {
  console.error(
    ["Babel could not transform these files:", ...failures].join("\n  "),
  );
  process.exit(1);
}

const current = [...skipped.keys()].toSorted();
const baseline = new Set<string>(
  existsSync(BASELINE)
    ? (JSON.parse(readFileSync(BASELINE, "utf8")) as string[])
    : [],
);
const added = current.filter((key) => !baseline.has(key));
const fixed = [...baseline].filter((key) => !skipped.has(key)).toSorted();
const seconds = ((Date.now() - started) / 1000).toFixed(1);
console.log(
  `React Compiler: ${files.length} files, ${compiled} functions compiled, ${current.length} skipped, ${added.length} new, ${fixed.length} fixed (${seconds} s)`,
);

if (process.argv.includes("--update")) {
  writeFileSync(BASELINE, `${JSON.stringify(current, null, 2)}\n`);
  console.log(`Wrote ${path.relative(root, BASELINE)}`);
  process.exit(0);
}
if (fixed.length > 0) {
  console.log(
    [
      `\nThe compiler now compiles ${fixed.length} function(s) of the baseline. Remove them from the baseline with \`pnpm run check:react-compiler --update\`:`,
      ...fixed,
    ].join("\n  "),
  );
}
if (added.length > 0) {
  console.error(
    [
      `\nReact Compiler skips ${added.length} function(s) that the baseline does not list. Each one loses its memoization:`,
      ...added.map(
        (key) =>
          `${key} (the compiler stopped at line ${skipped.get(key) ?? "?"})`,
      ),
    ].join("\n  "),
  );
  console.error(
    "\nChange the code so that the compiler can compile it. The message names the rule of React that the code breaks. Only a person decides that a skip may stay: then run `pnpm run check:react-compiler --update`, and commit the baseline.",
  );
  process.exit(1);
}
