import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isMainThread, parentPort, workerData } from "node:worker_threads";
import { reactCompilerEnvironment } from "./react-compiler-config.mjs";
import { skipKey } from "./react-compiler-coverage-lib.mjs";

// The code filter of `reactCompilerPreset` in @vitejs/plugin-react.
const compilerCodeFilter = /forwardRef|memo|\b(?:[A-Z]|use[A-Z0-9])/;

const locKey = (loc) => (loc ? `${loc.start.line}:${loc.start.column}` : null);

const nameOfFunction = (path) => {
  const { node } = path;
  if (node.id?.name) return node.id.name;
  if (node.key) return node.key.name ?? node.key.value ?? "anonymous";
  let current = path;
  while (current.parentPath) {
    const parent = current.parentPath;
    if (parent.isVariableDeclarator()) {
      return parent.node.id.name ?? "anonymous";
    }
    if (parent.isExportDefaultDeclaration()) return "default";
    if (parent.isAssignmentExpression()) {
      return parent.get("left").toString();
    }
    if (parent.isObjectProperty() || parent.isClassProperty()) {
      return parent.node.key.name ?? parent.node.key.value ?? "anonymous";
    }
    if (!parent.isCallExpression() && !parent.isTSAsExpression()) break;
    current = parent;
  }
  return "anonymous";
};

// Babel runs `pre` before any visitor, so the names come from the source
// before the compiler and the test id plugin change it.
const collectFunctionNames = (functionNames) => ({
  pre(file) {
    file.path.traverse({
      Function(path) {
        const name = nameOfFunction(path);
        functionNames.set(locKey(path.node.loc), name);
        functionNames.set(locKey(path.node.body.loc), name);
      },
    });
  },
});

const reasonOf = (event) => {
  if (event.kind === "CompileSkip") return event.reason;
  if (event.kind === "PipelineError") return "Pipeline error";
  const detail = event.detail;
  return String(detail?.reason ?? detail?.options?.reason ?? event.kind)
    .replace(/\s+/g, " ")
    .trim();
};

const stopLineOf = (event) => {
  const detail = event.detail;
  const loc =
    event.loc ??
    detail?.loc ??
    detail?.options?.loc ??
    detail?.options?.details?.find((item) => item.loc)?.loc;
  return loc?.start?.line ?? event.fnLoc?.start?.line ?? null;
};

export async function createFileAnalyzer({ repoRoot }) {
  // Resolve the packages as the frontend build does: Babel from
  // @rolldown/plugin-babel, the compiler from @vitejs/plugin-react.
  const frontendRequire = createRequire(
    resolve(repoRoot, "client/package.json"),
  );
  const babel = createRequire(
    frontendRequire.resolve("@rolldown/plugin-babel"),
  )("@babel/core");
  const compilerPluginPath = createRequire(
    frontendRequire.resolve("@vitejs/plugin-react"),
  ).resolve("babel-plugin-react-compiler");
  const { default: createUiTestIdBabelPlugin } = await import(
    pathToFileURL(
      resolve(repoRoot, "client/vite-plugins/ui-test-id-babel-plugin.mjs"),
    ).href
  );

  return function analyzeFile(file) {
    const filename = resolve(repoRoot, file);
    const code = readFileSync(filename, "utf8");
    if (!compilerCodeFilter.test(code)) {
      return { compiled: 0, skipped: [], functionKeys: [] };
    }
    const events = [];
    const functionNames = new Map();
    babel.transformSync(code, {
      filename,
      babelrc: false,
      configFile: false,
      code: false,
      ast: false,
      parserOpts: {
        sourceType: "module",
        allowAwaitOutsideFunction: true,
        plugins: file.endsWith(".tsx") ? ["typescript", "jsx"] : ["typescript"],
      },
      plugins: [
        () => collectFunctionNames(functionNames),
        [createUiTestIdBabelPlugin, { projectRoot: repoRoot }],
      ],
      presets: [
        () => ({
          plugins: [
            [
              compilerPluginPath,
              {
                environment: reactCompilerEnvironment,
                logger: {
                  logEvent: (_filename, event) => events.push(event),
                },
              },
            ],
          ],
        }),
      ],
    });

    // One entry per function: the compiler logs one CompileError for each
    // problem it found. The first is the reason it stopped, the stop line
    // comes from it, and the baseline key holds all of them. Events
    // without `fnLoc` come from checks that do not stop the compilation.
    const functions = new Map();
    for (const event of events) {
      const key = locKey(event.fnLoc);
      if (!key) continue;
      if (
        ![
          "CompileSuccess",
          "CompileError",
          "PipelineError",
          "CompileSkip",
        ].includes(event.kind)
      ) {
        continue;
      }
      const known = functions.get(key);
      if (known) {
        if (event.kind !== "CompileSuccess") {
          known.reasons.push(reasonOf(event));
        }
        continue;
      }
      functions.set(key, {
        kind: event.kind,
        line: event.fnLoc.start.line,
        column: event.fnLoc.start.column,
        name: functionNames.get(key) ?? event.fnName ?? "anonymous",
        reasons: [reasonOf(event)],
        stopLine: stopLineOf(event),
      });
    }

    // A file can hold more than one function with the same name. Number them
    // in source order, so the key does not depend on line numbers.
    const ordered = [...functions.values()].sort(
      (a, b) => a.line - b.line || a.column - b.column,
    );
    const nameCounts = new Map();
    let compiled = 0;
    const skipped = [];
    const functionKeys = [];
    for (const fn of ordered) {
      const count = (nameCounts.get(fn.name) ?? 0) + 1;
      nameCounts.set(fn.name, count);
      const name = count === 1 ? fn.name : `${fn.name}#${count}`;
      const functionKey = `${file} › ${name}`;
      functionKeys.push(functionKey);
      if (fn.kind === "CompileSuccess") {
        compiled += 1;
        continue;
      }
      skipped.push({
        key: skipKey(functionKey, fn.reasons),
        functionKey,
        stopLine: fn.stopLine,
      });
    }
    return { compiled, skipped, functionKeys };
  };
}

if (!isMainThread && parentPort && workerData?.reactCompilerWorker === true) {
  const { repoRoot, files, cursor, batchSize } = workerData;
  const analyzeFile = await createFileAnalyzer({ repoRoot });
  let compiled = 0;
  const skipped = [];
  const functionKeys = [];
  const transformFailures = [];

  while (true) {
    const start = Atomics.add(cursor, 0, batchSize);
    if (start >= files.length) break;
    const end = Math.min(start + batchSize, files.length);
    for (let index = start; index < end; index += 1) {
      const file = files[index];
      try {
        const result = analyzeFile(file);
        compiled += result.compiled;
        for (let order = 0; order < result.skipped.length; order += 1) {
          skipped.push({ index, order, entry: result.skipped[order] });
        }
        for (const key of result.functionKeys) functionKeys.push(key);
      } catch (error) {
        const message = String(error?.message ?? error).split("\n")[0];
        transformFailures.push({ index, message: `${file}: ${message}` });
      }
    }
  }

  const summary = {
    compiled,
    skipped,
    functionKeys,
    transformFailures,
  };
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Node worker_threads MessagePort has no targetOrigin argument.
  parentPort.postMessage(summary);
}
