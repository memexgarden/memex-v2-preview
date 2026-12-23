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

const operation = (name: string) =>
  `client/src/features/notes/utils/${name}-operations.ts`;
const signalProblems = (problems: string[]) =>
  problems.filter((problem) => problem.endsWith("(logic-signal)"));

test("checks an operation function that receives the signal", async (context) => {
  const reported = {
    parameter:
      "export async function load(deps: Deps, signal: AbortSignal) { await deps.api.get({ signal }); deps.cache.set(1); }",
    property:
      "export async function load(ctx: Context) { const { signal } = ctx; await ctx.deps.api.get({ signal }); ctx.deps.cache.set(1); }",
    "property-read":
      "export const load = async (ctx: Context) => { await ctx.deps.api.get({ signal: ctx.signal }); ctx.deps.cache.set(1); };",
    destructured:
      "export const load = async ({ deps, signal }: Context) => { await deps.api.get({ signal }); deps.cache.set(1); };",
    "destructured-dependency":
      "export const load = async ({ deps: { cache, api }, signal }: Context) => { await api.get({ signal }); cache.set(1); };",
    "destructured-default":
      "export const load = async ({ deps, signal }: Context = context) => { await deps.api.get({ signal }); deps.cache.set(1); };",
    getter:
      "export async function load(ctx: Context) { const signal = ctx.getSignal(); if (signal.aborted) return; await ctx.deps.api.get(); ctx.deps.cache.set(1); }",
    "getter-destructured":
      "export async function load({ deps, getSignal }: Context) { await deps.api.get({ signal: getSignal() }); deps.cache.set(1); }",
    "unused-pick":
      'export async function load(ctx: Pick<Context, "deps" | "getSignal">) { await ctx.deps.api.get(); ctx.deps.cache.set(1); }',
    "unused-literal":
      "export async function load(ctx: Shared & { signal: AbortSignal }) { await ctx.deps.api.get(); ctx.deps.cache.set(1); }",
    "unused-interface":
      "interface Context { deps: any; signal: AbortSignal }\nexport async function load(ctx: Context) { await ctx.deps.api.get(); ctx.deps.cache.set(1); }",
    "unused-type":
      "export async function load(ctx: Context) { await ctx.deps.api.get(); ctx.deps.cache.set(1); }\ntype Context = { deps: any; getSignal(): AbortSignal };",
    expression:
      "export const load = async function (ctx: Context, signal: AbortSignal) { await ctx.deps.api.get({ signal }); ctx.deps.cache.set(1); };",
    generator:
      "export async function* load(ctx: Context, signal: AbortSignal) { yield await ctx.deps.api.get({ signal }); ctx.deps.cache.set(1); }",
    effect:
      "export const load = (ctx: Context, signal: AbortSignal) => Effect.gen(function* () { yield* ctx.deps.api.get({ signal }); ctx.deps.cache.set(1); });",
    "promise-callback":
      "export function load(ctx: Context, signal: AbortSignal) { void ctx.deps.api.get({ signal }).then(() => ctx.deps.cache.set(1)); }",
    nested:
      'export async function load(ctx: Context) { await ctx.executeTask("load", async () => { const a = await ctx.deps.api.get({ signal: ctx.signal }); ctx.deps.cache.set(a); }); }',
    factory:
      "export const createLoad = (ctx: Context) => { const signal = ctx.getSignal(); return async () => { await ctx.deps.api.get({ signal }); ctx.deps.cache.set(1); }; };",
    alias:
      "export async function load(ctx: Context) { const { deps, signal } = ctx; await deps.api.get({ signal }); deps.cache.set(1); }",
    "alias-member":
      "export async function load(ctx: Context) { const deps = ctx?.deps; await deps.api.get({ signal: ctx.signal }); deps.cache?.set(1); }",
    "context-alias":
      "export async function load(ctx: Context) { const context = ctx; const signal = context.signal; await context.deps.api.get(); context.deps.cache.set(1); }",
    "context-alias-chain":
      "export async function load(ctx: Context) { const first = ctx; const second = first; const { signal } = second; await second.deps.api.get({ signal }); second.deps.cache.set(1); }",
    "context-alias-mixed":
      "export async function load(ctx: Context) { const context = ctx; await ctx.deps.api.get({ signal: context.signal }); ctx.deps.cache.set(1); }",
    "context-alias-cycle":
      "export async function load(ctx: Context, signal: AbortSignal) { const a = b, b = a; a.signal; await ctx.deps.api.get({ signal }); ctx.deps.cache.set(1); }",
    // A rule that fails on the cycle reports nothing.
    cycle:
      "export async function load(ctx: Context, signal: AbortSignal) { const a = b.deps, b = a.deps; await ctx.deps.api.get({ signal }); a.set(1); ctx.deps.cache.set(1); }",
    inputs:
      "export async function save(ctx: Context) { await ctx.deps.api.put({ signal: ctx.signal }); ctx.inputs.onSaved?.(); }",
    "inputs-getter":
      "export async function save(ctx: Context) { await ctx.deps.api.put({ signal: ctx.signal }); ctx.getInputs().onSaved(); }",
    "inputs-destructured":
      "export async function save(ctx: Context) { const { onSaved } = ctx.getInputs(); await ctx.deps.api.put({ signal: ctx.signal }); onSaved(); }",
    "inputs-constant":
      "export async function save(ctx: Context) { const onSaved = ctx.getInputs().onSaved; await ctx.deps.api.put({ signal: ctx.signal }); onSaved(); }",
    event:
      'export async function save(ctx: Context) { await ctx.deps.api.put({ signal: ctx.signal }); ctx.events.emit({ type: "saved" }); }',
    navigation:
      'export async function save(ctx: Context) { await ctx.deps.api.put({ signal: ctx.signal }); window.location.assign("/"); }',
    loop: "export async function load(ctx: Context, signal: AbortSignal, ids: string[]) { for (const id of ids) { ctx.deps.cache.set(id); await ctx.deps.api.get({ signal }); } }",
  };
  const problems = await lint(
    context,
    Object.fromEntries(
      Object.entries(reported).map(([name, code]) => [
        operation(name),
        `${code}\n`,
      ]),
    ),
  );

  assert.deepEqual(
    signalProblems(problems),
    Object.keys(reported)
      .map((name) => `${operation(name)}: architecture(logic-signal)`)
      .toSorted(),
  );
});

test("reports an operation function that receives Logic state but no signal", async (context) => {
  const problems = await lint(context, {
    [operation("callback")]:
      "export async function load(ctx: Context) { const a = await ctx.deps.api.get(); ctx.setState({ a }); ctx.deps.cache.set(a); }\n",
    [operation("destructured")]:
      "export async function load({ deps, getState }: Context) { await deps.api.get(getState().id); deps.cache.set(1); }\n",
    [operation("pick")]:
      'export async function load(ctx: Pick<Context, "deps" | "setState">) { await ctx.deps.api.get(); ctx.deps.cache.set(1); }\n',
    [operation("inputs")]:
      "export async function save(ctx: Context) { await ctx.deps.api.put(); ctx.getInputs().onSaved(); }\n",
    "client/src/features/notes/ui/notes-operations.ts":
      "export async function load(ctx: Context) { await ctx.deps.api.get(); ctx.setState({}); ctx.deps.cache.set(1); }\n",
    [operation("alias")]:
      "export async function load(ctx: Context) { const context = ctx; await context.deps.api.get(); context.setState({}); context.deps.cache.set(1); }\n",
    [operation("allowed")]: [
      "export async function load(ctx: Context) { const a = await ctx.deps.api.get(); ctx.setState({ a }); }",
      "export async function plain(deps: Deps) { await deps.api.get(); deps.cache.set(1); }",
      "export async function plainContext(ctx: Context) { await ctx.deps.api.get(); ctx.deps.cache.set(1); }",
      "export const later = (setState: SetState) => setState({ a: 1 });",
    ].join("\n"),
  });

  assert.deepEqual(
    signalProblems(problems),
    [
      "client/src/features/notes/ui/notes-operations.ts",
      ...["alias", "callback", "destructured", "inputs", "pick"].map(operation),
    ].map((file) => `${file}: architecture(logic-signal)`),
  );
});

test("allows an operation function that checks or passes the signal", async (context) => {
  const allowed = [
    "export async function check(ctx: Context) { const signal = ctx.getSignal(); await ctx.deps.api.get(); if (signal.aborted) return; ctx.deps.cache.set(1); }",
    "export async function checkGetter(ctx: Context) { await ctx.deps.api.get(); if (ctx.getSignal().aborted) return; ctx.getInputs().onSaved(); }",
    "export async function checkProperty(ctx: Context) { await ctx.deps.api.get(); if (ctx.signal.aborted) return; ctx.events.emit({}); }",
    "export async function thrown({ deps, signal }: Context) { await deps.api.get(); signal.throwIfAborted(); deps.cache.set(1); }",
    "export async function passed(deps: Deps, signal: AbortSignal) { await deps.api.get(); await deps.api.put({ init: { signal } }); }",
    "export async function passedProperty(ctx: Context) { await ctx.deps.api.get(); await ctx.deps.api.put(1, ctx.signal); }",
    "export async function passedGetter(ctx: Context) { await ctx.deps.api.get(); await ctx.deps.api.put({ abort: ctx.getSignal() }); }",
    "export async function named(ctx: Context) { const options = { signal: ctx.signal }; await ctx.deps.api.get(); await ctx.deps.api.put(options); }",
    "export async function state(ctx: Context) { await ctx.deps.api.get({ signal: ctx.signal }); ctx.setState({ a: ctx.getState().a }); await ctx.refresh(); }",
    "export async function before(ctx: Context, signal: AbortSignal) { ctx.deps.cache.set(1); await ctx.deps.api.get({ signal }); }",
    "export async function nested(ctx: Context) { const signal = ctx.signal; await Promise.all(ctx.ids.map(async (id) => { await ctx.deps.api.get(id); if (!signal.aborted) ctx.deps.cache.set(id); })); }",
    "export async function data(ctx: Context) { const { items } = ctx.deps.store.state; const { ids } = ctx.getInputs(); await ctx.deps.api.get({ signal: ctx.signal }); ctx.setState({ a: items.map(String), b: ids.map(String) }); }",
    "export async function alias(ctx: Context) { const context = ctx; const signal = context.signal; await context.deps.api.get(); if (signal.aborted) return; context.deps.cache.set(1); }",
    "export async function aliasPassed(ctx: Context) { const first = ctx; const second = first; await second.deps.api.get(); await second.deps.api.put({ signal: second.signal }); }",
    "export async function otherObject(ctx: Context) { const other = createContext(); const signal = other.signal; await ctx.deps.api.get({ signal }); ctx.deps.cache.set(1); }",
    "export async function own(ctx: Context, signal: AbortSignal) { const deps = createDeps(); await ctx.deps.api.get({ signal }); deps.cache.set(1); }",
    "export async function remove(ctx: Context) {",
    "  await ctx.deps.api.delete();",
    "  // oxlint-disable-next-line architecture/logic-signal -- A deleted note cannot keep its draft.",
    "  ctx.deps.drafts.clear();",
    "}",
  ].join("\n");
  const problems = await lint(context, {
    [operation("allowed")]: allowed,
    "client/src/features/notes/utils/load-operations.test.ts":
      "export async function load(deps: Deps, signal: AbortSignal) { await deps.api.get(); deps.cache.set(1); }\n",
    // A background Logic has no page that closes.
    "client/src/features/notes/logic/load-operations.ts":
      "export async function load(deps: Deps, signal: AbortSignal) { await deps.api.get(); deps.cache.set(1); }\n",
    "server/src/features/notes/utils/load-operations.ts":
      "export async function load(deps: Deps, signal: AbortSignal) { await deps.api.get(); deps.cache.set(1); }\n",
    // A Logic class and an operation function in one file do not share names.
    [logic("shared")]: `${inClass([
      "  async save() { const { onSaved } = this.currentInputs; if (onSaved) await this.setState({}); }",
      "  async helper(ctx: any) { await ctx.wait(); ctx.deps.cache.set(ctx.signal ? 1 : 2); }",
    ])}export async function save(ctx: Context, signal: AbortSignal) { const onSaved = () => 1; await ctx.deps.api.put({ signal }); onSaved(); }\n`,
  });

  assert.deepEqual(signalProblems(problems), []);
});
