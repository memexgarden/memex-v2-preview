import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  checkAppTestInputs,
  extractRuntimeSpecifiers,
} from "./check-app-test-inputs.ts";
import {
  computeRepoInputHashes,
  hashJobInputs,
  loadProjectCiInputs,
  matchesJobInput,
  PROJECT_INPUTS_FILE,
  readGitEntries,
} from "./ci-inputs.ts";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const gitEnv: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: os.devNull,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Person",
  GIT_AUTHOR_EMAIL: "person@example.test",
  GIT_COMMITTER_NAME: "Person",
  GIT_COMMITTER_EMAIL: "person@example.test",
};

function makeTempRepo(t: test.TestContext): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ci-inputs-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync("git", ["init", "--initial-branch=main"], {
    cwd: dir,
    env: gitEnv,
    stdio: "ignore",
  });
  return dir;
}

function writeAndStage(root: string, files: Record<string, string>) {
  for (const [file, content] of Object.entries(files)) {
    const full = path.join(root, file);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  execFileSync("git", ["add", "."], {
    cwd: root,
    env: gitEnv,
    stdio: "ignore",
  });
}

test("job input filters classify UI, server, docs, script, and shared files accurately", () => {
  const cases: {
    file: string;
    appTests: boolean;
    browser: boolean;
    liveStart: boolean;
    scriptTests: boolean;
  }[] = [
    {
      file: "server/src/features/ai/services/anthropic-ai-service.ts",
      appTests: true,
      browser: true,
      liveStart: true,
      scriptTests: true,
    },
    {
      file: "client/src/features/notes/ui/notes-page.tsx",
      appTests: false,
      browser: true,
      liveStart: false,
      scriptTests: false,
    },
    {
      file: "client/src/features/notes/ui/notes.css",
      appTests: false,
      browser: true,
      liveStart: false,
      scriptTests: false,
    },
    {
      file: "client/src/features/core/ui/routes.tsx",
      appTests: false,
      browser: true,
      liveStart: false,
      scriptTests: false,
    },
    {
      file: "client/src/features/core/ui/theme.css",
      appTests: false,
      browser: true,
      liveStart: false,
      scriptTests: false,
    },
    {
      file: "client/src/features/core/ui/coss/toast.tsx",
      appTests: true,
      browser: true,
      liveStart: false,
      scriptTests: true,
    },
    {
      file: "client/src/features/core/ui/coss.css",
      appTests: false,
      browser: true,
      liveStart: false,
      scriptTests: true,
    },
    {
      file: "client/src/features/notes/ui/notes-logic.ts",
      appTests: true,
      browser: true,
      liveStart: false,
      scriptTests: false,
    },
    {
      file: "client/src/features/notes/ui/notes-logic.test.ts",
      appTests: true,
      browser: false,
      liveStart: false,
      scriptTests: false,
    },
    {
      file: "client/src/features/core/logic/use-logic.test.tsx",
      appTests: true,
      browser: false,
      liveStart: false,
      scriptTests: false,
    },
    {
      file: "client/src/features/core/tests/browser/built-app.spec.ts",
      appTests: false,
      browser: true,
      liveStart: false,
      scriptTests: true,
    },
    {
      file: "client/src/features/notes/screens/notes.screens.ts",
      appTests: false,
      browser: true,
      liveStart: false,
      scriptTests: false,
    },
    {
      file: "server/src/features/notes/logic/notes-logic.ts",
      appTests: true,
      browser: true,
      liveStart: true,
      scriptTests: false,
    },
    {
      file: "server/src/features/core/server/http-app.ts",
      appTests: true,
      browser: true,
      liveStart: true,
      scriptTests: true,
    },
    {
      file: "common/src/features/core/logic/logic.ts",
      appTests: true,
      browser: true,
      liveStart: true,
      scriptTests: false,
    },
    {
      file: ".env.example",
      appTests: true,
      browser: false,
      liveStart: true,
      scriptTests: true,
    },
    {
      file: "scripts/check-live-start.ts",
      appTests: false,
      browser: false,
      liveStart: true,
      scriptTests: true,
    },
    {
      file: "scripts/pr-ready.ts",
      appTests: false,
      browser: false,
      liveStart: false,
      scriptTests: true,
    },
    {
      file: "docs/agents/ci.md",
      appTests: false,
      browser: false,
      liveStart: false,
      scriptTests: true,
    },
    {
      file: "README.md",
      appTests: false,
      browser: false,
      liveStart: false,
      scriptTests: true,
    },
    {
      file: "testing/e2e/scenarios/sign-up.e2e.ts",
      appTests: false,
      browser: false,
      liveStart: false,
      scriptTests: false,
    },
    {
      file: "lint/api-route-lists.json",
      appTests: true,
      browser: false,
      liveStart: false,
      scriptTests: true,
    },
    {
      file: "lint.project.json",
      appTests: true,
      browser: false,
      liveStart: false,
      scriptTests: true,
    },
    {
      file: "package.json",
      appTests: true,
      browser: true,
      liveStart: true,
      scriptTests: true,
    },
    {
      file: ".github/workflows/ci.yml",
      appTests: true,
      browser: true,
      liveStart: true,
      scriptTests: true,
    },
    {
      file: ".github/actions/find-markers/action.yml",
      appTests: true,
      browser: true,
      liveStart: true,
      scriptTests: true,
    },
    {
      file: "scripts/ci-browser-skip-blocked.sh",
      appTests: true,
      browser: true,
      liveStart: true,
      scriptTests: true,
    },
    {
      file: "scripts/ci-main-markers.sh",
      appTests: true,
      browser: true,
      liveStart: true,
      scriptTests: true,
    },
    {
      file: "scripts/ci-inputs.ts",
      appTests: true,
      browser: true,
      liveStart: true,
      scriptTests: true,
    },
  ];

  for (const row of cases) {
    assert.equal(
      matchesJobInput("appTests", row.file),
      row.appTests,
      `appTests mismatch for ${row.file}`,
    );
    assert.equal(
      matchesJobInput("browser", row.file),
      row.browser,
      `browser mismatch for ${row.file}`,
    );
    assert.equal(
      matchesJobInput("liveStart", row.file),
      row.liveStart,
      `liveStart mismatch for ${row.file}`,
    );
    assert.equal(
      matchesJobInput("scriptTests", row.file),
      row.scriptTests,
      `scriptTests mismatch for ${row.file}`,
    );
  }
});

test("project CI input config extends exclude and include rules and rejects invalid files", (t) => {
  const dir = makeTempRepo(t);
  writeAndStage(dir, {
    [PROJECT_INPUTS_FILE]: JSON.stringify({
      exclude: {
        appTests: ["deploy/", "research/chart-survey/"],
        scriptTests: ["deploy/", "scripts/shadow-setup*"],
      },
      include: {
        browser: ["extra-assets/"],
      },
    }),
  });
  const project = loadProjectCiInputs(dir);
  assert.equal(matchesJobInput("appTests", "deploy/web.sh", project), false);
  assert.equal(
    matchesJobInput("appTests", "research/chart-survey/run.ts", project),
    false,
  );
  assert.equal(
    matchesJobInput("scriptTests", "scripts/shadow-setup.test.ts", project),
    false,
  );
  assert.equal(
    matchesJobInput("browser", "extra-assets/logo.png", project),
    true,
  );
  // Always-included files cannot be excluded by project config.
  assert.equal(
    matchesJobInput("appTests", ".github/workflows/ci.yml", {
      exclude: { appTests: [".github/"] },
    }),
    true,
  );

  writeFileSync(
    path.join(dir, PROJECT_INPUTS_FILE),
    JSON.stringify({ exclude: { unknownJob: ["deploy/"] } }),
  );
  assert.throws(() => loadProjectCiInputs(dir), /unknown job/);

  writeFileSync(
    path.join(dir, PROJECT_INPUTS_FILE),
    JSON.stringify({ exclude: { appTests: ["../escape"] } }),
  );
  assert.throws(() => loadProjectCiInputs(dir), /relative paths/);
});

test("project CI input config accepts hosted-only jobs and rejects script tests and unknown names", (t) => {
  const dir = makeTempRepo(t);
  const write = (value: unknown) =>
    writeAndStage(dir, { [PROJECT_INPUTS_FILE]: JSON.stringify(value) });
  write({ hostedOnly: ["appTests", "browser", "liveStart"] });
  const project = loadProjectCiInputs(dir);
  assert.deepEqual(project, {
    hostedOnly: ["appTests", "browser", "liveStart"],
  });
  // The hosted plan step hashes the same inputs, so the setting cannot
  // make a marker of hosted CI match other files.
  const entries = readGitEntries(dir);
  assert.deepEqual(computeRepoInputHashes(dir), hashJobInputs(entries));

  write({ hostedOnly: ["scriptTests"] });
  assert.throws(
    () => loadProjectCiInputs(dir),
    /hostedOnly cannot contain "scriptTests"\. Use only appTests, browser, liveStart\./,
  );
  write({ hostedOnly: ["e2e"] });
  assert.throws(() => loadProjectCiInputs(dir), /cannot contain "e2e"/);
  write({ hostedOnly: "appTests" });
  assert.throws(
    () => loadProjectCiInputs(dir),
    /hostedOnly must be a list of job names/,
  );
});

test("index entries and committed tree entries hash identically for the same tree", (t) => {
  const dir = makeTempRepo(t);
  writeAndStage(dir, {
    "client/src/features/demo/ui/demo-logic.ts": "export const a = 1;\n",
    "client/src/features/demo/ui/demo-page.tsx":
      "export const Page = () => null;\n",
    "server/src/features/demo/logic/demo-logic.ts": "export const b = 2;\n",
  });
  execFileSync("git", ["commit", "-m", "Start"], {
    cwd: dir,
    env: gitEnv,
    stdio: "ignore",
  });
  const fromIndex = hashJobInputs(readGitEntries(dir));
  const fromTree = hashJobInputs(readGitEntries(dir, "HEAD"));
  assert.deepEqual(fromIndex, fromTree);

  // Changing only a feature `.tsx` file changes `browser` without changing
  // `appTests`, `liveStart`, or `scriptTests`.
  writeAndStage(dir, {
    "client/src/features/demo/ui/demo-page.tsx":
      "export const Page = () => 1;\n",
  });
  const afterUiEdit = computeRepoInputHashes(dir);
  assert.equal(afterUiEdit.appTests, fromTree.appTests);
  assert.equal(afterUiEdit.liveStart, fromTree.liveStart);
  assert.equal(afterUiEdit.scriptTests, fromTree.scriptTests);
  assert.notEqual(afterUiEdit.browser, fromTree.browser);
});

test("runtime specifier extractor ignores types, comments, and strings while catching runtime imports", () => {
  const source = `
    // import { commented } from "./commented.js";
    /* export { blocked } from "./blocked.js"; */
    import type { TypeOnly } from "./type-only.js";
    import { type InlineTypeOnly } from "./inline-type-only.js";
    import { type MixedType, realValue } from "./mixed.js";
    import DefaultVal from "./default.js";
    import "./side-effect.css";
    export type { ReExportType } from "./reexport-type.js";
    export { type OnlyTypeExport } from "./reexport-inline-type.js";
    export { realExport } from "./reexport-runtime.js";
    const text = 'import("./inside-string.js")';
    const tpl = \`import { x } from "./inside-template.js"\`;
    const loaded = await import("./dynamic.js");
  `;
  assert.deepEqual(extractRuntimeSpecifiers(source), [
    "./mixed.js",
    "./default.js",
    "./side-effect.css",
    "./reexport-runtime.js",
    "./dynamic.js",
  ]);
});

test("appTests boundary check passes on this repository and flags runtime imports of excluded UI files", (t) => {
  assert.deepEqual(checkAppTestInputs(repoRoot), []);

  const dir = makeTempRepo(t);
  writeAndStage(dir, {
    "client/src/features/demo/ui/card.tsx":
      "export function helper() { return 1; }\nexport interface CardProps { label: string }\n",
    "client/src/features/demo/ui/style.css": ".x { color: red; }\n",
    "client/src/features/demo/ui/demo-logic.ts":
      'import type { CardProps } from "./card.js";\nexport const p: CardProps = { label: "ok" };\n',
    "client/src/features/demo/ui/demo-logic.test.ts":
      'import { p } from "./demo-logic.js";\nexport const tested = p;\n',
  });
  assert.deepEqual(checkAppTestInputs(dir), []);

  writeAndStage(dir, {
    "client/src/features/demo/ui/demo-logic.ts":
      'import { helper } from "./card.js";\nimport "./style.css";\nexport const v = helper();\n',
  });
  const violations = checkAppTestInputs(dir);
  assert.equal(violations.length, 2);
  assert.deepEqual(violations.map((v) => v.target).toSorted(), [
    "client/src/features/demo/ui/card.tsx",
    "client/src/features/demo/ui/style.css",
  ]);
  assert.equal(
    violations[0]!.entry,
    "client/src/features/demo/ui/demo-logic.test.ts",
  );
});
