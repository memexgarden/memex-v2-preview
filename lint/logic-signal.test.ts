import assert from "node:assert/strict";
import test from "node:test";
import { lint } from "./lint-fixture.ts";

const logic = (name: string) => `client/src/features/notes/ui/${name}-logic.ts`;
const inClass = (body: string[]) =>
  `import { Logic } from "../../core/logic/logic.js";\nexport class NotesLogic extends Logic<any, any> {\n${body.join("\n")}\n}\n`;

test("checks the signal after an await before a write outside the Logic", async (context) => {
  const problems = await lint(context, {
    [logic("deps")]: inClass([
      "  async load() { await this.deps.api.get(); this.deps.cache.set(1); }",
    ]),
    [logic("effect")]: inClass([
      "  load() { return Effect.gen({ self: this }, function* () { yield* this.deps.api.get(); this.deps.cache.set(1); }); }",
    ]),
    [logic("task")]: inClass([
      '  async load() { await this.executeTask("load", async () => { const a = await this.deps.api.get({ signal: this.signal }); this.deps.cache.set(a); }); }',
    ]),
    [logic("input")]: inClass([
      "  async save() { await this.deps.api.put(); this.currentInputs.onSaved(); }",
    ]),
    [logic("input-destructured")]: inClass([
      "  async save() { const { onSaved } = this.currentInputs; await this.deps.api.put(); onSaved(); }",
    ]),
    [logic("event")]: inClass([
      '  async save() { await this.deps.api.put(); this.events.emit({ type: "saved" }); }',
    ]),
    [logic("navigation")]: inClass([
      '  async save() { await this.deps.api.put(); window.location.assign("/"); history.pushState(null, ""); }',
    ]),
    [logic("then")]: inClass([
      "  load() { void this.deps.api.get().then(() => this.deps.cache.set(1)); }",
    ]),
    [logic("loop")]: inClass([
      "  async load(ids: string[]) { for (const id of ids) { this.deps.cache.set(id); await this.deps.api.get(id); } }",
    ]),
    [logic("check-too-early")]: inClass([
      "  async load() { if (this.signal.aborted) return; await this.deps.api.get(); this.deps.cache.set(1); }",
    ]),
    [logic("subclass")]: [
      'import { NotesLogic } from "./base-logic.js";',
      "class Base extends NotesLogic {}",
      "export class Inner extends Base {",
      "  async load() { await this.deps.api.get(); this.deps.cache.set(1); }",
      "}",
    ].join("\n"),

    [logic("allowed")]: inClass([
      "  effect() { const signal = this.signal; return Effect.gen({ self: this }, function* () { yield* this.deps.api.get(); if (signal.aborted) return; this.deps.cache.set(1); }); }",
      "  async check() { await this.deps.api.get(); if (this.signal.aborted) { return; } this.deps.cache.set(1); }",
      "  async thrown() { await this.deps.api.get(); this.signal.throwIfAborted(); this.events.emit({}); }",
      "  async passed() { await this.deps.api.get(); await this.deps.api.put({ init: { signal: this.signal } }); }",
      "  async named() { const options = { signal: this.signal }; await this.deps.api.get(); await this.deps.api.put(options); }",
      "  async local(signal: AbortSignal) { await this.deps.api.get(); if (signal.aborted) return; this.deps.cache.set(1); }",
      "  async state() { await this.deps.api.get(); this.setState({ a: 1 }); this.helper(); }",
      "  async before() { this.deps.cache.set(1); await this.deps.api.get(); }",
      "  async branch(a: boolean) { if (a) { await this.deps.api.get(); } else { this.deps.cache.set(1); } }",
      "  async guarded(ids: string[]) { while (ids.length && !this.signal.aborted) { this.deps.cache.set(1); await this.deps.api.get(); } }",
      "  load() { void this.deps.api.get().then(() => { if (!this.signal.aborted) this.deps.cache.set(1); }); }",
      "  async wait() { await this.deps.api.get(); this.deps.cache.size; }",
    ]),
    "client/src/features/notes/ui/other.ts":
      "export class Store { async load(deps: any) { await deps.api.get(); deps.cache.set(1); } }\n",
    "server/src/features/notes/logic/notes-logic.ts": inClass([
      "  async load() { await this.deps.api.get(); this.deps.cache.set(1); }",
    ]),
    "client/src/features/notes/ui/notes-logic.test.ts": inClass([
      "  async load() { await this.deps.api.get(); this.deps.cache.set(1); }",
    ]),
  });

  assert.deepEqual(
    problems.filter((problem) => problem.endsWith("(logic-signal)")),
    [
      "check-too-early",
      "deps",
      "effect",
      "event",
      "input-destructured",
      "input",
      "loop",
      "navigation",
      "navigation",
      "subclass",
      "task",
      "then",
    ].map((name) => `${logic(name)}: architecture(logic-signal)`),
  );
});
