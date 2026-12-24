import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { builtInConfig, lintScope } from "./checks/lint-scope.ts";

function scopeOf(
  context: TestContext,
  changed: string[],
  sources: Record<string, string>,
) {
  const root = mkdtempSync(path.join(os.tmpdir(), "lint-scope-"));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(sources)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  return lintScope({ root, changed, sources: Object.keys(sources) });
}

test("adds the files that import a changed file, but not their importers", (context) => {
  assert.deepEqual(
    scopeOf(context, ["client/src/a.ts"], {
      "client/src/a.ts": "export const a = 1;",
      "client/src/b.ts": 'import { a } from "./a.js";\nexport const b = a;',
      "client/src/c.ts": 'import { b } from "./b";\nexport const c = b;',
      "client/src/lazy.ts": 'export const load = () => import("./a");',
      "client/src/other.ts": "export const other = 1;",
    }),
    { files: ["client/src/a.ts", "client/src/b.ts", "client/src/lazy.ts"] },
  );
});

test("follows a base class through re-exports and subclasses", (context) => {
  assert.deepEqual(
    scopeOf(context, ["client/src/base.ts"], {
      "client/src/base.ts": "export class Base extends Logic {}",
      "client/src/index.ts": 'export { Base } from "./base";',
      "client/src/local.ts": 'import { Base } from "./base";\nexport { Base };',
      "client/src/list.ts":
        'import { Base } from "./local";\nclass List extends Base {}',
      "client/src/panel.ts":
        'import { Base } from ".";\nexport class Panel extends Base {}',
      "client/src/settings.ts":
        'import { Panel } from "./panel";\nclass Settings extends Panel {}',
    }),
    {
      files: [
        "client/src/base.ts",
        "client/src/index.ts",
        "client/src/list.ts",
        "client/src/local.ts",
        "client/src/panel.ts",
        "client/src/settings.ts",
      ],
    },
  );
});

test("keeps the importers of a deleted file", (context) => {
  assert.deepEqual(
    scopeOf(context, ["client/src/gone.ts"], {
      "client/src/user.ts": 'import { gone } from "./gone";',
    }),
    { files: ["client/src/user.ts"] },
  );
});

test("checks a changed agent hook", (context) => {
  assert.deepEqual(
    scopeOf(context, [".agents/hooks/guard.ts"], {
      ".agents/hooks/guard.ts": "",
    }),
    { files: [".agents/hooks/guard.ts"] },
  );
});

test("needs no project rule for a change outside the linted code", (context) => {
  assert.deepEqual(
    scopeOf(context, ["docs/guide.md"], { "client/src/a.ts": "" }),
    { files: [] },
  );
});

test("checks every file after a change that each file can depend on", (context) => {
  for (const file of [
    ".oxlintrc.json",
    "lint/paths.ts",
    "scripts/checks/oxlint-ui-plugin.mjs",
    "client/tsconfig.json",
    "client/src/features/core/ui/theme.css",
  ]) {
    assert.deepEqual(scopeOf(context, [file], {}), { all: `${file} changed` });
  }
});

test("the built-in config has no rule of a JavaScript plugin", () => {
  assert.deepEqual(
    builtInConfig({
      plugins: ["react"],
      jsPlugins: ["./plugin.ts"],
      rules: { "no-empty": "error", "react/jsx-key": "error", "own/rule": 1 },
      overrides: [{ jsPlugins: [], rules: { "own/rule": 0, "no-var": 0 } }],
    }),
    {
      plugins: ["react"],
      rules: { "no-empty": "error", "react/jsx-key": "error" },
      overrides: [{ rules: { "no-var": 0 } }],
    },
  );
});
