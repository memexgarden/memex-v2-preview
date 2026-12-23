import assert from "node:assert/strict";
import test from "node:test";
import { lint } from "./lint-fixture.ts";
import { feature } from "./lint-test-helpers.ts";

const notes = feature("notes");

test("applies the import rules to a type expression", async (context) => {
  const problems = await lint(context, {
    [`${notes}/utils/private.ts`]:
      'export type Helper = import("../../other/utils/helper.js").Helper;\n',
    [`${notes}/utils/module.ts`]:
      'export type Helper = (typeof import("../../other/utils/helper.js"))["helper"];\n',
    [`${notes}/utils/implementation.ts`]:
      'export type Mail = import("../services/smtp-mail-service.js").SmtpMailService;\n',
    [`${notes}/utils/vendor.ts`]:
      'export type Database = import("kysely").Kysely<unknown>;\n',
    [`${notes}/storage/layer.ts`]:
      'export type Parent = import("../logic/notes-logic.js").NotesLogic;\n',
    // The rule needs the imported name to find a Service interface.
    [`${notes}/storage/service.ts`]:
      'export type Deps = { billing: import("../../billing/types.js").BillingServiceInterface };\n',
    [`${notes}/storage/own-service.ts`]:
      'export type Deps = { mail: import("../types.js").MailServiceInterface };\n',
    "client/src/features/notes/ui/notes-logic.ts":
      'export type Plugin = import("./notes-global-plugin.js").NotesGlobalPlugin;\n',
    // Imports that each rule permits.
    [`${notes}/utils/public.ts`]:
      'export type Other = import("../../other/types.js").Other;\n',
    [`${notes}/storage/public.ts`]:
      'export type Deps = {\n  logger: import("../../core/services/types.js").LoggerServiceInterface;\n  id: import("../../billing/types.js").BillingId;\n  nested: import("../../billing/types.js").Billing.Id;\n};\n',
  });

  assert.deepEqual(
    problems.filter((problem) =>
      /(?:feature-boundaries|layer-imports|service-implementations|global-plugin-imports|vendor-imports)\)$/.test(
        problem,
      ),
    ),
    [
      "client/src/features/notes/ui/notes-logic.ts: architecture(global-plugin-imports)",
      `${notes}/storage/layer.ts: architecture(layer-imports)`,
      `${notes}/storage/own-service.ts: architecture(layer-imports)`,
      `${notes}/storage/service.ts: architecture(layer-imports)`,
      `${notes}/utils/implementation.ts: architecture(service-implementations)`,
      `${notes}/utils/module.ts: architecture(feature-boundaries)`,
      `${notes}/utils/private.ts: architecture(feature-boundaries)`,
      `${notes}/utils/vendor.ts: stack(vendor-imports)`,
    ],
  );
});
