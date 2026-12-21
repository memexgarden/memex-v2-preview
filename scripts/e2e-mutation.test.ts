import assert from "node:assert/strict";
import test from "node:test";
import { mutateAssertion } from "./e2e-mutation.ts";

test("mutation changes one expectation and preserves its assertion line", () => {
  const source =
    'await app.open("/");\nawait expect(screen).toContainText(owner.name);\n';
  assert.deepEqual(
    mutateAssertion(
      source,
      ".toContainText(owner.name)",
      '.toContainText("wrong")',
    ),
    {
      source:
        'await app.open("/");\nawait expect(screen).toContainText("wrong");\n',
      line: 2,
    },
  );
});

test("mutation rejects actions, multiple replacements, and a different matcher", () => {
  const source = "await expect(screen).toContainText(owner.name);";
  for (const replacement of [
    '.toContainText("wrong"); await app.open("/other")',
    ".toContainText(await changePrerequisite())",
    '.toHaveText("wrong")',
  ]) {
    assert.throws(() =>
      mutateAssertion(source, ".toContainText(owner.name)", replacement),
    );
  }
  assert.throws(() =>
    mutateAssertion(
      source + source,
      ".toContainText(owner.name)",
      '.toContainText("wrong")',
    ),
  );
});
