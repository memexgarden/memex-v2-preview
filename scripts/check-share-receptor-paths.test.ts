import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  checkShareReceptorPaths,
  formatShareReceptorViolations,
} from "./checks/check-share-receptor-paths.mjs";
import { MOBILE_SHARE_RECEPTOR_PATHSPECS } from "./deploy/release/mobile-inputs.mjs";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

function makeFixture(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "share-receptor-check-"));
  for (const [relPath, content] of Object.entries(files)) {
    const abs = path.join(dir, relPath);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content, "utf8");
  }
  return dir;
}

test("passes on the current repository share-receptor files", () => {
  const result = checkShareReceptorPaths({ root: repoRoot });
  assert.ok(result.files.length > 0, "expected share-receptor files");
  assert.deepEqual(result.violations, []);
});

test("allows covered features, core, ui-theme, and type-only imports", () => {
  const root = makeFixture({
    "client/touchpoints/web/mobile-saved-page-main.tsx": [
      'import "@/features/core/ui/app.css";',
      'import "@/features/ui-theme/fonts.css";',
      'import { MobileSavedPage } from "@/features/mobile-saved-page/ui";',
      'import { MobileSheetButton } from "@/features/mobile-bottom-sheet/ui/sheet-button";',
      'import type { SearchResult } from "@/features/search/types";',
      'import type { TagEntity } from "@app/common/features/page-interactions/types";',
      'import { type Foo } from "@/features/dashboard/types";',
      'export type { Bar } from "@app/common/features/views/types";',
      "// import { ignored } from '@/features/dashboard/ui';",
    ].join("\n"),
    "client/src/features/mobile-saved-page/ui/index.tsx": [
      'import { bridge } from "@app/common/features/mobile-saved-page/utils/bridge-protocol";',
      'import { helper } from "../mobile-bottom-sheet/ui/sheet-button";',
      "export const MobileSavedPage = () => [bridge, helper];",
    ].join("\n"),
  });
  try {
    const result = checkShareReceptorPaths({
      root,
      pathspecs: MOBILE_SHARE_RECEPTOR_PATHSPECS,
      ignoredFeatures: new Set(["core", "ui-theme"]),
      allowedImports: new Set(),
    });
    assert.deepEqual(result.violations, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("fails when a share-receptor file imports uncovered @/features, @app/common/features, or relative feature paths", () => {
  const root = makeFixture({
    "client/touchpoints/web/mobile-saved-page-main.tsx": [
      'import { Dashboard } from "@/features/dashboard/ui";',
      'export { MobileSavedPage } from "@/features/mobile-saved-page/ui";',
    ].join("\n"),
    "client/src/features/mobile-saved-page/ui/saved.tsx": [
      'import { rank } from "@app/common/features/search/ranking";',
      'import { openDrawer } from "../../annotations/ui/drawer";',
      'const lazy = () => import("@/features/settings/panel");',
      "export const x = [rank, openDrawer, lazy];",
    ].join("\n"),
    "common/src/features/mobile-saved-page/bridge.ts": [
      'export { something } from "../entitlements/plans";',
    ].join("\n"),
  });
  try {
    const result = checkShareReceptorPaths({
      root,
      pathspecs: MOBILE_SHARE_RECEPTOR_PATHSPECS,
      ignoredFeatures: new Set(["core", "ui-theme"]),
      allowedImports: new Set(),
    });
    assert.deepEqual(
      result.violations.map((v) => `${v.file} -> ${v.featureDir}`),
      [
        "client/src/features/mobile-saved-page/ui/saved.tsx -> common/src/features/search",
        "client/src/features/mobile-saved-page/ui/saved.tsx -> client/src/features/annotations",
        "client/src/features/mobile-saved-page/ui/saved.tsx -> client/src/features/settings",
        "client/touchpoints/web/mobile-saved-page-main.tsx -> client/src/features/dashboard",
        "common/src/features/mobile-saved-page/bridge.ts -> common/src/features/entitlements",
      ],
    );
    const formatted = formatShareReceptorViolations(result.violations);
    assert.match(formatted, /MOBILE_SHARE_RECEPTOR_PATHSPECS/);
    assert.match(formatted, /client\/src\/features\/dashboard/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("ignores test files under share-receptor folders", () => {
  const root = makeFixture({
    "client/src/features/mobile-saved-page/ui/saved.test.tsx":
      'import { fixture } from "@/features/dashboard/testing";\nexport { fixture };\n',
  });
  try {
    const result = checkShareReceptorPaths({
      root,
      pathspecs: MOBILE_SHARE_RECEPTOR_PATHSPECS,
      ignoredFeatures: new Set(["core", "ui-theme"]),
      allowedImports: new Set(),
    });
    assert.deepEqual(result.files, []);
    assert.deepEqual(result.violations, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
