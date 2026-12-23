import assert from "node:assert/strict";
import test from "node:test";
import { lint } from "./lint-fixture.ts";

const RULE = "(no-effect-runner)";
const service = (name: string) =>
  `server/src/features/notes/services/${name}.ts`;
const runFromEffect = (runner: string) =>
  `import { Effect } from "effect";\nexport const run = () => Effect.${runner}(Effect.succeed(1));\n`;

test("blocks direct Effect execution in backend Logic, HTTP handlers, Service, Storage, and React components", async (context) => {
  const problems = await lint(context, {
    "server/src/features/core/handlers/error-responses.ts":
      runFromEffect("runPromiseExit"),
    "server/src/features/core/server/http-app.ts": runFromEffect("runPromise"),
    "server/src/features/notes/handlers/notes-handlers.ts":
      runFromEffect("runPromise"),
    "server/src/features/notes/logic/notes-logic.ts": runFromEffect("runSync"),
    "server/src/features/notes/services/demo-service.ts":
      runFromEffect("runPromise"),
    "client/src/features/notes/services/demo-service.ts":
      runFromEffect("runPromiseExit"),
    "common/src/features/core/services/demo-service.ts":
      runFromEffect("runSync"),
    "server/src/features/notes/storage/demo-storage.ts":
      runFromEffect("runFork"),
    "client/src/features/notes/storage/demo-storage.ts":
      runFromEffect("runSyncExit"),
    "client/src/features/notes/ui/demo-page.tsx":
      'import { Effect } from "effect";\nexport const DemoPage = () => { Effect.runCallback(Effect.succeed(1)); return null; };\n',
  });

  assert.deepEqual(
    problems.filter((problem) => problem.endsWith(RULE)),
    [
      "client/src/features/notes/services/demo-service.ts: stack(no-effect-runner)",
      "client/src/features/notes/storage/demo-storage.ts: stack(no-effect-runner)",
      "client/src/features/notes/ui/demo-page.tsx: stack(no-effect-runner)",
      "common/src/features/core/services/demo-service.ts: stack(no-effect-runner)",
      "server/src/features/core/handlers/error-responses.ts: stack(no-effect-runner)",
      "server/src/features/core/server/http-app.ts: stack(no-effect-runner)",
      "server/src/features/notes/handlers/notes-handlers.ts: stack(no-effect-runner)",
      "server/src/features/notes/logic/notes-logic.ts: stack(no-effect-runner)",
      "server/src/features/notes/services/demo-service.ts: stack(no-effect-runner)",
      "server/src/features/notes/storage/demo-storage.ts: stack(no-effect-runner)",
    ],
  );
});

test("recognizes Effect aliases, effect/Effect imports, and piped runners", async (context) => {
  const problems = await lint(context, {
    [service("aliased-import")]:
      'import { Effect as Eff } from "effect";\nexport const run = () => Eff.runPromise(Eff.succeed(1));\n',
    [service("computed-member")]:
      'import { Effect } from "effect";\nexport const run = () => Effect["runSync"](Effect.succeed(1));\n',
    [service("destructured")]:
      'import { Effect } from "effect";\nconst { runPromiseExit: runExit } = Effect;\nexport const run = () => runExit(Effect.succeed(1));\n',
    [service("local-alias")]:
      'import { Effect } from "effect";\nconst E = Effect;\nconst runFn = E.runCallback;\nexport const run = () => runFn(Effect.succeed(1));\n',
    [service("module-alias")]:
      'import { runPromise as exec, succeed } from "effect/Effect";\nexport const run = () => exec(succeed(1));\n',
    [service("module-named")]:
      'import { runFork, succeed } from "effect/Effect";\nexport const run = () => runFork(succeed(1));\n',
    [service("module-namespace")]:
      'import * as Eff from "effect/Effect";\nexport const run = () => Eff.runSyncExit(Eff.succeed(1));\n',
    [service("package-namespace")]:
      'import * as EffectPkg from "effect";\nexport const run = () => EffectPkg.Effect.runPromise(EffectPkg.Effect.succeed(1));\n',
    [service("pipe-call")]:
      'import { Effect, pipe as flow } from "effect";\nexport const run = () => flow(Effect.succeed(1), Effect.runPromise);\n',
    [service("pipe-method")]:
      'import { Effect } from "effect";\nexport const run = () => Effect.succeed(1).pipe(Effect.runPromise);\n',
    [service("with-context")]:
      'import { Effect } from "effect";\nexport const run = (ctx: never) => Effect.runPromiseWith(ctx)(Effect.succeed(1));\n',
  });

  assert.deepEqual(
    problems.filter((problem) => problem.endsWith(RULE)),
    [
      "aliased-import",
      "computed-member",
      "destructured",
      "local-alias",
      "module-alias",
      "module-named",
      "module-namespace",
      "package-namespace",
      "pipe-call",
      "pipe-method",
      "with-context",
    ].map((name) => `${service(name)}: stack(no-effect-runner)`),
  );
});

test("ignores non-runner Effect helpers and unrelated functions with runner names", async (context) => {
  const problems = await lint(context, {
    [service("compose-effect")]:
      'import { Effect } from "effect";\nexport const ok = () => Effect.tryPromise(() => Promise.resolve(1));\n',
    "server/src/features/notes/storage/compose-module.ts":
      'import { succeed } from "effect/Effect";\nexport const ok = () => succeed(1);\n',
    [service("local-function")]:
      "function runPromise() {\n  return 1;\n}\nexport const ok = () => runPromise();\n",
    [service("local-object")]:
      "const Effect = { runPromise: () => 1 };\nexport const ok = () => Effect.runPromise();\n",
    [service("other-import")]:
      'import { runPromise, runSync } from "./local-runner";\nexport const ok = () => [runPromise(), runSync()];\n',
    "client/src/features/notes/ui/unrelated-page.tsx":
      "export const Page = ({ runner }: { runner: { runFork(): void } }) => {\n  runner.runFork();\n  return null;\n};\n",
    "server/src/features/notes/storage/type-only.ts":
      'import type { Effect } from "effect";\nconst Effect = { runPromise: () => 1 };\nexport type Sample = Effect.Effect<number>;\nexport const ok = () => Effect.runPromise();\n',
  });

  assert.deepEqual(
    problems.filter((problem) => problem.endsWith(RULE)),
    [],
  );
});

test("allows Effect execution in handler-effect.ts, CLI scripts, tests, and central task runners", async (context) => {
  const problems = await lint(context, {
    "server/src/features/core/handlers/handler-effect.ts":
      runFromEffect("runPromiseExit"),
    "server/src/features/core/server/start.ts": runFromEffect("runPromise"),
    "server/src/features/core/scripts/migrate.ts": runFromEffect("runPromise"),
    "scripts/run-tool.ts": runFromEffect("runPromise"),
    "common/src/features/core/logic/logic.ts": runFromEffect("runPromiseExit"),
    "client/src/features/core/logic/keyed-saves-plugin.ts":
      runFromEffect("runPromiseExit"),
    "client/src/features/notes/ui/notes-logic.ts":
      runFromEffect("runPromiseExit"),
    "server/src/features/notes/handlers/notes-handlers.test.ts":
      runFromEffect("runPromise"),
    "server/src/features/notes/handlers/notes-handlers.spec.ts":
      runFromEffect("runPromise"),
    "server/src/features/core/tests/api.ts": runFromEffect("runPromise"),
    "server/src/features/notes/services/demo-service.test.ts":
      runFromEffect("runPromise"),
    "server/src/features/notes/storage/demo-storage.test.ts":
      runFromEffect("runPromise"),
    "client/src/features/notes/ui/demo-page.test.tsx":
      runFromEffect("runPromise"),
    "client/src/features/core/tests/full-application.ts":
      runFromEffect("runPromise"),
  });

  assert.deepEqual(
    problems.filter((problem) => problem.endsWith(RULE)),
    [],
  );
});

test("tracks assigned runners, computed names and forwarded calls", async (context) => {
  const cases = {
    assigned: "let exec; exec = Effect.runPromise; exec(work);",
    namespaceUpdate:
      "let E = Effect; E = E ?? local; E.runSync(Effect.succeed(1));",
    runnerUpdate:
      "let exec = Effect.runSync; exec = flag ? exec : local; exec(work);",
    forwardedUpdate:
      "let exec = Effect.runSync; exec = traced(exec); exec(work);",
    conditional:
      "let exec = local; if (flag) exec = Effect.runSync; exec(work);",
    captured:
      "let exec; const run = () => exec(work); exec = Effect.runSync; run();",
    destructured: "let exec; ({ ['runFork']: exec } = Effect); exec(work);",
    nested: "const { Effect: { runSync: exec } } = pkg; exec(work);",
    computed: "const key = 'run' + 'Callback'; Effect[key](work);",
    template: "const kind = 'Promise'; Effect[`run${kind}`]?.(work);",
    alias:
      "const key = 'runSync' as const; const E = pkg['Effect']; const exec = E[key]; exec(work);",
    callback: "const exec = Effect.runPromise; queue.then(exec);",
    apply: "Effect.runPromise.apply(undefined, [work]);",
    bind: "const exec = Effect.runPromise.bind(null); exec(work);",
    call: "Effect.runPromise.call(null, work);",
    sequence: "(0, Effect.runPromise)(work);",
    alternative: "(flag ? Effect.runSync : local)(work);",
    forwarded: "export const getRunner = () => Effect.runPromise;",
    returned: "function getRunner() { return Effect.runPromise; }",
    exported: "export const exec = Effect.runPromise;",
    exportedPattern: "export const { runPromise } = Effect;",
    exportedAlias: "const exec = Effect.runPromise; export { exec };",
    reexported: "export { runPromise as exec } from 'effect/Effect';",
    property: "class Example { exec = Effect.runSync; }",
    defaultParameter: "function invoke(exec = Effect.runSync) { exec(work); }",
    multiple:
      "let exec = local; exec = Effect.runSync; exec(work); exec = local; exec();",
    aliasBeforeChange:
      "let exec = Effect.runSync; const first = exec; exec = local; first(work);",
    keyChoice: "const key = flag ? 'succeed' : 'runSync'; Effect[key](work);",
    object: "const methods = { exec: Effect.runPromise }; methods.exec(work);",
    dynamic: "const E = await import('effect/Effect'); E.runPromise(work);",
    required: "const { Effect: E } = require('effect'); E.runSync(work);",
  };
  const problems = await lint(
    context,
    Object.fromEntries(
      Object.entries(cases).map(([name, code]) => [
        service(name),
        `import { Effect } from "effect"; import * as pkg from "effect";\n${code}\n`,
      ]),
    ),
  );
  assert.deepEqual(
    problems.filter((problem) => problem.endsWith(RULE)),
    Object.keys(cases)
      .map((name) => `${service(name)}: stack(no-effect-runner)`)
      .toSorted(),
  );
});

test("resolves the binding at the use and ignores unrelated values", async (context) => {
  const problems = await lint(context, {
    [service("parameter")]:
      'import { Effect } from "effect"; function local(Effect) { Effect.runSync(); }',
    [service("named")]:
      'import { runSync as exec } from "effect/Effect"; { const exec = local; exec(); }',
    [service("siblings")]:
      'import { Effect } from "effect"; function first() { const exec = Effect.runSync; } function second(exec) { exec(); }',
    [service("overwritten")]:
      'import { Effect } from "effect"; let exec = Effect.runSync; exec = local; exec();',
    [service("overwritten-capture")]:
      'import { Effect } from "effect"; let exec = Effect.runSync; exec = local; export const run = () => exec();',
    [service("earlier")]:
      'import { Effect } from "effect"; let exec = local; exec(); exec = Effect.runSync;',
    [service("key")]:
      'import { Effect } from "effect"; const key = "runSync"; { const key = "succeed"; Effect[key](1); }',
    [service("shadow-require")]:
      'function local(require) { const E = require("effect/Effect"); E.runSync(); }',
    [service("cycle")]: "let one, two; one = two; two = one; one();",
  });
  assert.deepEqual(
    problems.filter((problem) => problem.endsWith(RULE)),
    [],
  );
});

test("strict mode checks all selected layouts and only allows exact boundary files", async (context) => {
  const task = "common/src/features/core/logic/logic-task.ts";
  const handler = "server/src/features/core/handlers/handler-effect.ts";
  const processFile = "tools/launcher/start.mjs";
  const protectedFiles = [
    service("runner-service"),
    "client/src/features/media/storage/cache.ts",
    "client/src/features/search/ui/page.tsx",
    "server/src/features/search/logic/search-logic.ts",
    "server/src/features/search/handlers/search.ts",
  ];
  const blocked = [
    ...protectedFiles,
    "common/src/features/users/logic/logic-task.ts",
    "common/src/features/core/logic/logic-task.js",
    "mobile/src/features/search/ui/search-logic.ts",
    "mobile/src/features/search/ui/page.tsx",
    "sdk/src/transport.ts",
    "provider-runtime/src/features/core/handlers/handler-effect.ts",
    "provider-runtime/src/features/jobs/logic/job-logic.ts",
    "server/src/features/core/handlers/handler-effect.js",
    "functions/jobs/index.ts",
    "browser/services/worker.ts",
    "touchpoints/web/src/features/search/ui/search-logic.ts",
    "tools/launcher/other.mjs",
    "nested/tools/launcher/start.mjs",
    "tools/launcher/start.cjs",
  ];
  const allowed = [
    task,
    handler,
    processFile,
    "sdk/run.test.ts",
    "mobile/worker.spec.tsx",
  ];
  const problems = await lint(
    context,
    Object.fromEntries(
      [...blocked, ...allowed].map((file) => [
        file,
        file.endsWith(".cjs")
          ? 'const { Effect } = require("effect"); Effect.runPromise(work);'
          : runFromEffect("runPromise"),
      ]),
    ),
    {
      rules: {
        "stack/no-effect-runner": [
          "error",
          {
            strict: true,
            boundaryFiles: [
              task,
              handler,
              processFile,
              ...protectedFiles,
              "tools/launcher/",
              "**/other.mjs",
            ],
          },
        ],
      },
    },
  );
  assert.deepEqual(
    problems.filter((problem) => problem.endsWith(RULE)),
    blocked.map((file) => `${file}: stack(no-effect-runner)`).toSorted(),
  );
});

test("strict mode has no implicit task or process boundaries", async (context) => {
  const files = [
    "common/src/features/core/logic/logic-task.ts",
    "server/src/features/core/handlers/handler-effect.ts",
    "server/src/features/core/server/start.ts",
    "sdk/src/run.ts",
  ];
  const problems = await lint(
    context,
    Object.fromEntries(files.map((file) => [file, runFromEffect("runSync")])),
    {
      rules: { "stack/no-effect-runner": ["error", { strict: true }] },
    },
  );
  assert.deepEqual(
    problems.filter((problem) => problem.endsWith(RULE)),
    files.map((file) => `${file}: stack(no-effect-runner)`).toSorted(),
  );
});

test("checks runners passed to JSX props and respects shadowed callbacks", async (context) => {
  const page = "client/src/features/notes/ui/editor-page.tsx";
  const alias = "client/src/features/notes/ui/alias-page.tsx";
  const problems = await lint(context, {
    [page]: `
      import { Effect } from "effect";
      const Direct = () => <Editor run={Effect.runPromise} />;
    `,
    [alias]: `
      import { Effect } from "effect";
      const exec = Effect.runSync;
      const Alias = () => <Editor run={exec} />;
    `,
    "client/src/features/notes/ui/local-page.tsx": `
      import { runSync as exec } from "effect/Effect";
      const Local = ({ exec }) => <Editor run={exec} />;
    `,
  });
  assert.deepEqual(
    problems.filter((problem) => problem.endsWith(RULE)),
    [`${alias}: stack(no-effect-runner)`, `${page}: stack(no-effect-runner)`],
  );
});
