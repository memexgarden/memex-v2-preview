import assert from "node:assert/strict";
import test from "node:test";
import { lint } from "./lint-fixture.ts";
import { describeFile } from "./paths.ts";

const notes = "server/src/features/notes";
const boundary = (file: string) =>
  `${notes}/${file}: architecture(feature-boundaries)`;

const describe = (file: string) => {
  const { isTest, isTestFile } = describeFile(`/app/${notes}/${file}`) ?? {};
  return { isTest, isTestFile };
};

test("tells test code from product code by its name and folder", () => {
  const testFile = { isTest: true, isTestFile: true };
  const support = { isTest: true, isTestFile: false };
  const product = { isTest: false, isTestFile: false };

  assert.deepEqual(describe("logic/notes-logic.test.ts"), testFile);
  assert.deepEqual(describe("services/test-services.ts"), support);
  assert.deepEqual(describe("ui/test-fixtures/harness.ts"), support);
  assert.deepEqual(describe("ui/test-fixtures/deep/user.json"), support);
  assert.deepEqual(describe("ui/test-fixtures.ts"), support);
  for (const file of [
    "services/test.ts",
    "services/latest-services.ts",
    "services/tests.ts",
    "tests/setup.ts",
    "ui/fixtures/user.ts",
  ]) {
    assert.deepEqual(describe(file), product, file);
  }
});

test("keeps test support files out of product code", async (context) => {
  const imports =
    'import { mail } from "../services/test-services.js";\nimport { user } from "../utils/test-fixtures/user.js";\nexport const values = [mail, user];\n';
  const problems = await lint(context, {
    [`${notes}/services/test-services.ts`]: "export const mail = 1;\n",
    [`${notes}/utils/test-fixtures/user.ts`]:
      'import { mail } from "../../services/test-services.js";\nexport const user = mail;\n',
    [`${notes}/utils/product-name.ts`]:
      'import { mail } from "../services/test-services.js";\nexport const value = mail;\n',
    [`${notes}/utils/product-folder.ts`]:
      'export { user } from "./test-fixtures/user.js";\n',
    [`${notes}/logic/notes.test.ts`]: imports,
    [`${notes}/utils/test-harness.ts`]: imports,
    [`${notes}/tests/setup.ts`]:
      'import { mail } from "../services/test-services.js";\nexport const setup = mail;\n',
    // A composition root is product code.
    "server/src/features/core/live/index.ts":
      'import { mail } from "../../notes/services/test-services.js";\nexport const live = mail;\n',
  });

  assert.deepEqual(
    problems.filter((problem) => problem.includes("(feature-boundaries)")),
    [
      "server/src/features/core/live/index.ts: architecture(feature-boundaries)",
      boundary("utils/product-folder.ts"),
      boundary("utils/product-name.ts"),
    ],
  );
});

test("gives a test support file the architecture rules of tests and the other rules of product code", async (context) => {
  const code =
    'import { MailService } from "../../mail/services/mail-service.js";\nimport { sql } from "kysely";\nexport const values = [new MailService(), sql];\n';
  const problems = await lint(context, {
    "server/src/features/mail/services/mail-service.ts":
      "export class MailService {}\n",
    [`${notes}/utils/test-services.ts`]: code,
    [`${notes}/utils/services.ts`]: code,
    [`${notes}/utils/services.test.ts`]: code,
  });

  const inUtils = problems.filter((file) => file.startsWith(`${notes}/utils/`));
  assert.deepEqual(inUtils, [
    boundary("utils/services.ts"),
    `${notes}/utils/services.ts: architecture(no-construction)`,
    `${notes}/utils/services.ts: architecture(service-implementations)`,
    `${notes}/utils/services.ts: stack(vendor-imports)`,
    `${notes}/utils/test-services.ts: stack(vendor-imports)`,
  ]);
});
