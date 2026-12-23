import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { lint } from "./lint-fixture.ts";
import { coreFiles } from "./lint-test-helpers.ts";
import { resolveImport } from "./paths.ts";

const common = "common/src/features";
const client = "client/src/features";
const mobile = "client/touchpoints/mobile/src/features";

/** Workspaces that resolve `@app/common` through a tsconfig.json path alias. */
const workspaces = {
  "common/package.json": JSON.stringify({
    name: "@app/common",
    exports: {
      "./features/notes/storage/notes-storage":
        "./src/features/notes/storage/notes-storage.ts",
      "./features/notes/types": "./src/features/notes/types.ts",
      "./features/billing/utils/price": "./src/features/billing/utils/price.ts",
      "./features/*": "./src/features/*.ts",
    },
  }),
  "client/package.json": JSON.stringify({ name: "client" }),
  // Comments and a trailing comma, as tsconfig.json allows.
  "client/tsconfig.json":
    '{\n  // The aliases of the web client.\n  "compilerOptions": {\n    "paths": { "@/*": ["./src/*"], "@app/common/*": ["../common/src/*"], },\n  },\n}\n',
  "client/touchpoints/mobile/package.json": JSON.stringify({ name: "mobile" }),
  "client/touchpoints/mobile/tsconfig.base.json": JSON.stringify({
    compilerOptions: {
      paths: {
        "~/*": ["./src/*"],
        "@/*": ["../../src/*"],
        "@app/common/*": ["../../../common/src/*"],
      },
    },
  }),
  "client/touchpoints/mobile/tsconfig.json": JSON.stringify({
    extends: ["expo/tsconfig.base", "./tsconfig.base"],
  }),
};

test("lets a workspace import another only through explicit package exports", async (context) => {
  const problems = await lint(context, {
    ...coreFiles("client"),
    ...workspaces,
    [`${common}/notes/storage/notes-storage.ts`]: "export const notes = 1;\n",
    [`${common}/notes/types.ts`]: "export type Note = string;\n",
    [`${common}/notes/utils/hidden.ts`]: "export const hidden = 1;\n",
    [`${common}/billing/utils/price.ts`]: "export const price = 1;\n",
    // The notes feature has one owner in every workspace.
    [`${client}/notes/ui/notes-view.ts`]:
      'import { notes } from "@app/common/features/notes/storage/notes-storage";\nimport type { Note } from "@app/common/features/notes/types";\nexport const view: Note = String(notes);\n',
    // A wildcard export is not explicit.
    [`${client}/notes/ui/hidden-view.ts`]:
      'import { hidden } from "@app/common/features/notes/utils/hidden";\nexport const view = hidden;\n',
    // An export of another feature is still private to that feature.
    [`${client}/notes/ui/price-view.ts`]:
      'import { price } from "@app/common/features/billing/utils/price";\nexport const view = price;\n',
    // A path into another workspace skips its package.
    [`${client}/notes/ui/relative-view.ts`]:
      'import type { Note } from "../../../../../common/src/features/notes/types";\nexport type View = Note;\n',
    // Expo reaches the web client's implementation through an alias.
    [`${mobile}/notes/ui/native-notes.ts`]:
      'import { view } from "@/features/notes/ui/notes-view";\nimport { local } from "~/features/notes/ui/local";\nexport const native = [view, local];\n',
    [`${mobile}/notes/ui/local.ts`]: "export const local = 1;\n",
    // A test also imports another workspace through its package.
    [`${client}/notes/ui/notes-view.test.ts`]:
      'import { hidden } from "../../../../../common/src/features/notes/utils/hidden";\nexport const value = hidden;\n',
  });

  assert.deepEqual(problems, [
    "client/src/features/notes/ui/hidden-view.ts: architecture(feature-boundaries)",
    "client/src/features/notes/ui/notes-view.test.ts: architecture(feature-boundaries)",
    "client/src/features/notes/ui/price-view.ts: architecture(feature-boundaries)",
    "client/src/features/notes/ui/relative-view.ts: architecture(feature-boundaries)",
    "client/touchpoints/mobile/src/features/notes/ui/native-notes.ts: architecture(feature-boundaries)",
  ]);
});

test("applies the layer rules to an import from another workspace", async (context) => {
  const problems = await lint(context, {
    ...coreFiles("client"),
    ...workspaces,
    "common/package.json": JSON.stringify({
      name: "@app/common",
      exports: {
        "./features/notes/services/sync-service":
          "./src/features/notes/services/sync-service.ts",
      },
    }),
    [`${common}/notes/services/types.ts`]:
      "export interface SyncServiceInterface {}\n",
    [`${common}/notes/services/sync-service.ts`]:
      'import type { SyncServiceInterface } from "./types.js";\nexport class SyncService implements SyncServiceInterface {}\n',
    [`${client}/notes/ui/notes-view.ts`]:
      'import { SyncService } from "@app/common/features/notes/services/sync-service";\nexport const view = SyncService;\n',
  });

  assert.deepEqual(problems, [
    "client/src/features/notes/ui/notes-view.ts: architecture(service-implementations)",
  ]);
});

test("resolves a workspace package that node_modules links", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "lint-workspaces-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "common/src"), { recursive: true });
  await writeFile(
    path.join(root, "common/package.json"),
    '{ "name": "@app/common" }',
  );
  await mkdir(path.join(root, "node_modules/@app"), { recursive: true });
  await symlink(
    path.join(root, "common"),
    path.join(root, "node_modules/@app/common"),
  );
  await mkdir(path.join(root, "node_modules/react"), { recursive: true });
  await writeFile(
    path.join(root, "node_modules/react/package.json"),
    '{ "name": "react" }',
  );
  const importer = path.join(root, "client/src/features/notes/ui/view.ts");

  assert.equal(
    resolveImport(importer, "@app/common/features/core/logic/logic"),
    path.join(root, "common/src/features/core/logic/logic"),
  );
  assert.equal(resolveImport(importer, "react"), null);
});

test("resolves an alias from an inherited baseUrl and a package export from its target", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "lint-workspaces-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const write = async (file: string, content: unknown) => {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), JSON.stringify(content));
  };
  // The parent config sets baseUrl and the child config sets paths.
  await write("client/tsconfig.base.json", {
    compilerOptions: { baseUrl: "./src" },
  });
  await write("client/tsconfig.json", {
    extends: "./tsconfig.base",
    compilerOptions: { paths: { "~/*": ["*"] } },
  });
  await write("common/package.json", {
    name: "@app/common",
    exports: {
      "./notes": {
        types: "./src/features/notes/index.ts",
        default: "./dist/features/notes/index.js",
      },
    },
  });
  await mkdir(path.join(root, "node_modules/@app"), { recursive: true });
  await symlink(
    path.join(root, "common"),
    path.join(root, "node_modules/@app/common"),
  );
  const importer = path.join(root, "client/src/features/notes/ui/view.ts");

  assert.equal(
    resolveImport(importer, "~/features/tags/types"),
    path.join(root, "client/src/features/tags/types"),
  );
  assert.equal(
    resolveImport(importer, "@app/common/notes"),
    path.join(root, "common/src/features/notes/index.ts"),
  );
});
