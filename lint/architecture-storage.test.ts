import assert from "node:assert/strict";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { lint, lintDirectory } from "./lint-fixture.ts";
import { coreFiles } from "./lint-test-helpers.ts";

const client = "client/src/features";

/** A copy of `lint/` beside a `lint.project.json`, which the plugins read. */
async function withProjectFile(context: TestContext, options: object) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "lint-storage-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  await cp(lintDirectory, path.join(directory, "lint"), { recursive: true });
  await writeFile(
    path.join(directory, "lint.project.json"),
    JSON.stringify(options),
  );
  return path.join(directory, "lint");
}

const files = {
  ...coreFiles("client"),
  "client/src/features/core/types.ts":
    "export interface FrontendStorage { notes: unknown; billing: unknown }\nexport interface App { storage: FrontendStorage }\n",
  [`${client}/billing/types.ts`]:
    "export interface BillingStorageInterface { read(): string; write(): void }\nexport declare class BillingStorage {}\n",
  // The feature's own Storage, and a selection of another feature's contract.
  [`${client}/notes/ui/notes-logic.ts`]:
    'import type { BillingStorageInterface } from "../../billing/types";\nimport type { App, FrontendStorage } from "../../core/types";\nexport interface Deps {\n  billing: Pick<BillingStorageInterface, "read">;\n  notes: App["storage"]["notes"];\n  drafts: Pick<FrontendStorage, "notes">;\n}\n',
  // The whole contract, a concrete class and the whole collection.
  [`${client}/notes/ui/wide-logic.ts`]:
    'import type { BillingStorageInterface as Billing, BillingStorage } from "../../billing/types";\nimport type { App as Application, FrontendStorage as Everything } from "../../core/types";\nexport interface Deps {\n  billing: Billing;\n  concrete: Pick<BillingStorage, "constructor">;\n  storage: Everything;\n  app: Application["storage"];\n  other: Application["storage"]["billing"];\n  picked: Pick<Everything, "billing">;\n}\n',
  // A composition root wires the whole collection.
  [`${client}/core/live/index.ts`]:
    'import type { FrontendStorage } from "../types";\nexport type All = FrontendStorage;\n',
};

const notes = `${client}/notes/ui/notes-logic.ts: architecture(own-storage)`;
const wide = `${client}/notes/ui/wide-logic.ts: architecture(own-storage)`;

test("keeps each feature to its own Storage", async (context) => {
  assert.deepEqual(await lint(context, files), [notes, ...Array(6).fill(wide)]);
});

test("lets a feature select the methods it uses from another feature's Storage contract when the project allows it", async (context) => {
  const plugins = await withProjectFile(context, { storageContracts: true });

  assert.deepEqual(
    await lint(context, files, { plugins }),
    Array(6).fill(wide),
  );
});

test("checks an `import()` type expression as it checks an import statement", async (context) => {
  const expression = `${client}/notes/ui/expression-logic.ts`;
  const allowed = `${client}/notes/ui/allowed-logic.ts`;
  const problem = `${expression}: architecture(own-storage)`;
  const expressions = {
    [allowed]:
      'export interface Deps {\n  billing: Pick<import("../../billing/types").BillingStorageInterface, "read">;\n  notes: import("../../core/types").App["storage"]["notes"];\n  drafts: Pick<import("../../core/types").FrontendStorage, "notes">;\n  own: import("../storage/notes-storage").NotesStorage;\n  props: import("../../core/logic/types").FrontendLogicProps<"notes">;\n}\n',
    [expression]:
      'export interface Deps {\n  billing: import("../../billing/types").BillingStorageInterface;\n  concrete: Pick<import("../../billing/types").BillingStorage, "constructor">;\n  storage: import("../../core/types").FrontendStorage;\n  app: import("../../core/types").App["storage"];\n  other: import("../../core/types").App["storage"]["billing"];\n  picked: Pick<import("../../core/types").FrontendStorage, "billing">;\n  props: import("../../core/logic/types").FrontendLogicProps<"billing">;\n}\n',
  };
  const plugins = await withProjectFile(context, { storageContracts: true });

  assert.deepEqual(await lint(context, expressions), [
    `${allowed}: architecture(own-storage)`,
    ...Array(7).fill(problem),
  ]);
  assert.deepEqual(
    await lint(context, expressions, { plugins }),
    Array(7).fill(problem),
  );
});
