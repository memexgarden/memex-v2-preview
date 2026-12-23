// Fixture of the tests of `architecture/logic-signal`.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { lint } from "./lint-fixture.ts";

const file = (name: string) => `client/src/features/notes/ui/${name}.ts`;
/** A UI Logic whose `load()` has this body. */
export const logic = (body: string) =>
  `class NotesLogic extends Logic { async load() { ${body} } }\n`;

/** Each `reported` file has one signal problem, and each `allowed` file has none. */
export async function checkSignals(
  context: TestContext,
  {
    reported,
    allowed,
    strict = false,
  }: {
    reported: Record<string, string>;
    allowed: Record<string, string>;
    strict?: boolean;
  },
) {
  assert.deepEqual(
    Object.keys(reported).filter((name) => name in allowed),
    [],
  );
  const problems = await lint(
    context,
    Object.fromEntries(
      Object.entries({ ...reported, ...allowed }).map(([name, code]) => [
        file(name),
        code,
      ]),
    ),
    strict
      ? { rules: { "architecture/logic-signal": ["error", { strict }] } }
      : {},
  );
  assert.deepEqual(
    problems.filter((problem) => problem.endsWith("(logic-signal)")),
    Object.keys(reported)
      .map((name) => `${file(name)}: architecture(logic-signal)`)
      .toSorted(),
  );
}
