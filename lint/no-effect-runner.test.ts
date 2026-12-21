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
