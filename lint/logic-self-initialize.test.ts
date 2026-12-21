import assert from "node:assert/strict";
import test from "node:test";
import { lint } from "./lint-fixture.ts";

const logic = (name: string) => `client/src/features/notes/ui/${name}-logic.ts`;
const inClass = (body: string, base = "Logic<any, any>") =>
  `export class ExampleLogic extends ${base} {\n${body}\n}\n`;
const load = "  async load() { await this.initialize(); }";

test("reports self-calls to initialize in frontend Logic classes", async (context) => {
  const problems = await lint(context, {
    [logic("direct")]: inClass(load),
    [logic("arrow")]: inClass("  load() { return () => this.initialize(); }"),
    [logic("plugin")]: inClass(load, "LogicPlugin"),
    [logic("subclass")]: inClass(load, "NotesLogic"),
    [logic("super")]: inClass(
      "  override initialize() { return super.initialize(); }",
    ),
    [logic("dependency")]: inClass(
      "  load() { return this.deps.other.initialize(); }",
    ),
    [logic("other")]: inClass(
      "  load(other: any) { return other.initialize(); }",
    ),
    [logic("unrelated")]: `export class Store {\n${load}\n}\n`,
    "client/src/features/notes/ui/example-logic.test.ts": inClass(load),
    "server/src/features/notes/logic/example-logic.ts": inClass(load),
  });

  assert.deepEqual(
    problems.filter((problem) => problem.endsWith("(logic-self-initialize)")),
    ["arrow", "direct", "plugin", "subclass"].map(
      (name) => `${logic(name)}: architecture(logic-self-initialize)`,
    ),
  );
});
