import assert from "node:assert/strict";
import test from "node:test";
import { lint } from "./lint-fixture.ts";
import { coreFiles } from "./lint-test-helpers.ts";

const client = "client/src/features";

test("lets a feature select the methods it uses from another feature's Storage contract", async (context) => {
  const storage = `${client}/billing/types.ts`;
  const problems = await lint(context, {
    ...coreFiles("client"),
    "client/src/features/core/types.ts":
      "export interface FrontendStorage { notes: unknown; billing: unknown }\nexport interface App { storage: FrontendStorage }\n",
    [storage]:
      "export interface BillingStorageInterface { read(): string; write(): void }\nexport declare class BillingStorage {}\n",
    [`${client}/notes/ui/notes-logic.ts`]:
      'import type { BillingStorageInterface } from "../../billing/types";\nimport type { App, FrontendStorage } from "../../core/types";\nexport interface Deps {\n  billing: Pick<BillingStorageInterface, "read">;\n  notes: App["storage"]["notes"];\n  drafts: Pick<FrontendStorage, "notes">;\n}\n',
    // The whole contract, a concrete class and the whole collection.
    [`${client}/notes/ui/wide-logic.ts`]:
      'import type { BillingStorageInterface as Billing, BillingStorage } from "../../billing/types";\nimport type { App, FrontendStorage } from "../../core/types";\nexport interface Deps {\n  billing: Billing;\n  concrete: Pick<BillingStorage, "constructor">;\n  storage: FrontendStorage;\n  app: App["storage"];\n  other: App["storage"]["billing"];\n  picked: Pick<FrontendStorage, "billing">;\n}\n',
    // A composition root wires the whole collection.
    [`${client}/core/live/index.ts`]:
      'import type { FrontendStorage } from "../types";\nexport type All = FrontendStorage;\n',
  });

  assert.deepEqual(problems, [
    "client/src/features/notes/ui/wide-logic.ts: architecture(own-storage)",
    "client/src/features/notes/ui/wide-logic.ts: architecture(own-storage)",
    "client/src/features/notes/ui/wide-logic.ts: architecture(own-storage)",
    "client/src/features/notes/ui/wide-logic.ts: architecture(own-storage)",
    "client/src/features/notes/ui/wide-logic.ts: architecture(own-storage)",
    "client/src/features/notes/ui/wide-logic.ts: architecture(own-storage)",
  ]);
});
