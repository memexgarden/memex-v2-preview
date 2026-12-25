// Worker and single-file Babel analyzer for `scripts/check-react-compiler.ts`.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { isMainThread, parentPort, workerData } from "node:worker_threads";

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

export interface SkippedFunction {
  key: string;
  stopLine: number | null;
}

export interface FileAnalysis {
  compiled: number;
  skipped: SkippedFunction[];
}

export interface WorkerSummary {
  compiled: number;
  skipped: { index: number; order: number; entry: SkippedFunction }[];
  failures: { index: number; message: string }[];
}

interface WorkerPayload {
  reactCompilerWorker: true;
  root: string;
  files: string[];
  cursor: Int32Array;
  batchSize: number;
}

// The code filter of `reactCompilerPreset` in @vitejs/plugin-react: the
// build compiles only a file that matches it.
const CODE_FILTER = /forwardRef|memo|\b(?:[A-Z]|use[A-Z0-9])/;

const RESULT_KINDS = new Set([
  "CompileSuccess",
  "CompileError",
  "PipelineError",
  "CompileSkip",
]);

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

export function createFileAnalyzer(
  root: string,
): (file: string) => FileAnalysis {
  // The packages that the frontend build loads: Babel from
  // @rolldown/plugin-babel, and the compiler from @vitejs/plugin-react.
  const frontendRequire = createRequire(path.join(root, "client/package.json"));
  const babel = createRequire(
    frontendRequire.resolve("@rolldown/plugin-babel"),
  )("@babel/core") as Babel;
  const compilerPlugin = createRequire(
    frontendRequire.resolve("@vitejs/plugin-react"),
  ).resolve("babel-plugin-react-compiler");

  return function analyze(file: string): FileAnalysis {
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
    const skipped: SkippedFunction[] = [];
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
  };
}

if (
  !isMainThread &&
  parentPort &&
  (workerData as Partial<WorkerPayload> | null)?.reactCompilerWorker === true
) {
  const { root, files, cursor, batchSize } = workerData as WorkerPayload;
  const analyze = createFileAnalyzer(root);
  let compiled = 0;
  const skipped: WorkerSummary["skipped"] = [];
  const failures: WorkerSummary["failures"] = [];

  while (true) {
    const start = Atomics.add(cursor, 0, batchSize);
    if (start >= files.length) {
      break;
    }
    const end = Math.min(start + batchSize, files.length);
    for (let index = start; index < end; index++) {
      const file = files[index]!;
      try {
        const result = analyze(file);
        compiled += result.compiled;
        for (let order = 0; order < result.skipped.length; order++) {
          skipped.push({ index, order, entry: result.skipped[order]! });
        }
      } catch (error) {
        failures.push({
          index,
          message: `${file}: ${String(error).split("\n")[0]}`,
        });
      }
    }
  }

  const summary: WorkerSummary = { compiled, skipped, failures };
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Node worker_threads MessagePort has no targetOrigin argument.
  parentPort.postMessage(summary);
}
