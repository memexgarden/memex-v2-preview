import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { lint } from "./lint-fixture.ts";

const file = (name: string) => `client/src/features/notes/ui/${name}.ts`;
const logic = (body: string) =>
  `class NotesLogic extends Logic { async load() { ${body} } }\n`;

async function checkSignals(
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

test("checks the value of the signal and the path to the call", async (context) => {
  const publish = (guard: string) =>
    logic(`await this.deps.api.get(); ${guard} this.events.emit({});`);
  const read = (argument: string) =>
    logic(`await prepare(); await this.deps.api.get(${argument});`);
  await checkSignals(context, {
    reported: {
      overwrite: read("{ ...{ signal: this.signal }, signal: unrelated }"),
      mutable: publish(
        "let signal = this.signal; signal = other; if (signal.aborted) return;",
      ),
      parameter:
        "async function load(ctx: Context, other: Request) { const run = ctx.signal; await ctx.deps.api.get(run); if (other.signal.aborted) return; ctx.events.emit({}); }",
      unrelated: publish("if (other.aborted) return;"),
      controller: publish("new AbortController().signal.throwIfAborted();"),
      shadowed: publish(
        "const signal = other.signal; if (signal.aborted) return;",
      ),
      ignored: publish("log(this.signal.aborted);"),
      reversed: publish("if (!this.signal.aborted) return;"),
      partial: publish("if (ready && this.signal.aborted) return;"),
      conditional: publish("if (ready) this.signal.throwIfAborted();"),
      branch: logic(
        "await prepare(); if (this.signal.aborted) this.deps.cache.set(1);",
      ),
      key: read("{ signal: other }"),
      value: read("other.signal"),
      nested: read("{ init: { signal: other.signal } }"),
      result: read("convert(this.signal)"),
      callback: read("() => this.signal"),
      flag: read("this.signal.aborted"),
      option: logic(
        "const opts = { signal: unrelated }; await prepare(); this.deps.api.get(opts);",
      ),
      ambiguousSpread: logic(
        "const signal = this.signal; await prepare(); await this.deps.api.get({ signal, ...extra });",
      ),
      computedSpread: logic(
        "const signal = this.signal; await prepare(); await this.deps.api.get({ signal, ...{ [key]: value } });",
      ),
      overwriteSpread: logic(
        "const signal = this.signal; await prepare(); await this.deps.api.get({ signal, ...{ signal: other } });",
      ),
      overwriteInitSpread: logic(
        'const signal = this.signal; await prepare(); await this.deps.api.get({ init: { signal }, ...{ init: { method: "GET" } } });',
      ),
      mutableSpread: logic(
        'const signal = this.signal; let extra = { method: "GET" }; await prepare(); await this.deps.api.get({ signal, ...extra });',
      ),
      compareReversed: logic(
        "const signal = this.signal; await read(); if (signal.aborted === false) return; this.events.emit({});",
      ),
      compareReversedNotTrue: logic(
        "const signal = this.signal; await read(); if (signal.aborted !== true) return; this.events.emit({});",
      ),
      compareLogical: logic(
        "const signal = this.signal; await read(); if ((count || signal.aborted) === true) return; this.events.emit({});",
      ),
      compareUnrelated: logic(
        "await read(); if (other.aborted === true) return; this.events.emit({});",
      ),
      switchFallthroughWait: logic(
        'switch (kind) { case "a": await read(); case "b": this.events.emit({}); break; }',
      ),
      switchFallthroughGuard: logic(
        'const signal = this.signal; await read(); switch (kind) { case "a": if (signal.aborted) return; case "b": this.events.emit({}); break; }',
      ),
      switchTooEarly: logic(
        'const signal = this.signal; switch (kind) { case "a": if (signal.aborted) return; await read(); this.events.emit({}); break; }',
      ),
      unrelatedCallback: logic(
        "subscribe({ onEvent: async (signal) => { await read(); if (signal.aborted) return; this.events.emit({}); } });",
      ),
      unrelatedConstructor:
        "class NotesLogic extends Logic { cache = new Other({ fetch: async (key, signal) => { await read(); await this.deps.api.get({ init: { signal } }); } }); }\n",
      cachedLoadWrongParam:
        "class NotesLogic extends Logic { cache = new CachedLoad({ fetch: async (signal) => { await read(); await this.deps.api.get({ init: { signal } }); } }); }\n",
      cachedLoadStore:
        "class NotesLogic extends Logic { cache = new CachedLoad({ store: async (key, signal) => { await read(); if (signal.aborted) return; this.events.emit({}); } }); }\n",
      cachedLoadShadow:
        "class NotesLogic extends Logic { cache = new CachedLoad({ fetch: async (key, signal) => { await read(signal).then(signal => { if (signal.aborted) return; this.events.emit({}); }); } }); }\n",
      operation:
        "async function load(ctx: Context) { const run = ctx.getSignal(); await ctx.deps.api.get(run); if (other.signal.aborted) return; ctx.events.emit({}); }",
      getter:
        "async function load({ deps, getSignal }: Context) { await prepare(); deps.api.get({ getSignal }); }",
    },
    allowed: {
      alias: logic(
        "const run = this.signal; const copy = run; await prepare(); if (copy.aborted || stale()) return; this.events.emit({});",
      ),
      destructure: logic(
        "const { signal: run } = this; await prepare(); if (!run.aborted && current()) this.events.emit({});",
      ),
      options: logic(
        "const run = this.signal; const init = { signal: run }; const options = { init }; await prepare(); await this.deps.api.get(options);",
      ),
      forwarded: logic(
        "const run = this.signal; await prepare(); await this.deps.api.get({ signal: combineSignals(run, deadline) });",
      ),
      destructuredOperation:
        "async function load({ deps, signal: run }: Context) { await prepare(); run.throwIfAborted(); deps.cache.set(1); }",
      aliasedGetter:
        "async function load(ctx: Context) { const alias = ctx; const { getSignal: get } = alias; const run = get(); await prepare(); await ctx.deps.api.get(run); }",
      exit: publish("if (this.signal.aborted) { log(); return; }"),
      short: logic(
        "await prepare(); !this.signal.aborted && this.events.emit({});",
      ),
      switchGuard: logic(
        'const signal = this.signal; switch (kind) { case "a": await read(); if (signal.aborted) return; this.events.emit({}); break; }',
      ),
      switchSeparate: logic(
        'switch (kind) { case "a": await read(); break; case "b": this.events.emit({}); break; }',
      ),
      cachedLoad:
        "class NotesLogic extends Logic { cache = new CachedLoad({ signal: () => this.signal, fetch: async (key, signal) => { await this.deps.api.first(key, { init: { signal } }); await this.deps.api.second(key, { init: { signal } }); } }); }\n",
      cachedLoadGuard:
        "class NotesLogic extends Logic { cache = new CachedLoad({ signal: () => this.signal, fetch: async (key, signal) => { await this.deps.api.first(key, { init: { signal } }); if (signal.aborted) return; this.events.emit({}); } }); }\n",
      compareTrue: logic(
        "const signal = this.signal; await read(); if (signal.aborted === true) return; this.events.emit({});",
      ),
      compareFalse: logic(
        "const signal = this.signal; await read(); if (signal.aborted === false) this.events.emit({});",
      ),
      compareNotFalse: logic(
        "const signal = this.signal; await read(); if (signal.aborted !== false) return; this.events.emit({});",
      ),
      compareNotTrue: logic(
        "const signal = this.signal; await read(); if (true !== signal.aborted) this.events.emit({});",
      ),
      harmlessSpread: logic(
        'const signal = this.signal; await prepare(); await this.deps.api.get({ signal, ...{ method: "GET" } });',
      ),
      harmlessConstSpread: logic(
        'const signal = this.signal; const extra = { method: "GET" }; await prepare(); await this.deps.api.get({ init: { signal }, ...extra });',
      ),
    },
  });
});

test("checks Promise and Effect continuations before a new read or publication", async (context) => {
  await checkSignals(context, {
    reported: {
      input: logic(
        "let { onSaved } = this.currentInputs; await read(); onSaved();",
      ),
      argument: logic("this.events.emit(await this.deps.api.get());"),
      sequence: logic(
        "return Effect.andThen(read(), Effect.sync(() => this.events.emit({})));",
      ),
      classAlias:
        "const Base = Logic; class Notes extends Base { async load() { await read(); this.events.emit({}); } }",
      aliasedRead: logic(
        "const { api } = this.deps; await prepare(); await api.get({signal: other});",
      ),
      aliasedOperation:
        "async function load(ctx: Context) { const api = ctx.deps.api; await prepare(ctx.signal); await api.get(); }",
      aliasedEffect: logic(
        "const { flatMap: next } = Effect; return next(read(), () => this.deps.api.readMore());",
      ),
      namespacedEffect:
        'import * as Library from "effect";\n' +
        logic("return Library.Effect.tap(read(), () => this.events.emit({}));"),
      postWrite: logic(
        "return Effect.uninterruptible(Effect.gen({ self: this }, function* () { yield* save(); yield* Effect.promise(() => this.currentInputs.onSaved()); }));",
      ),
      transport: logic(
        "return Effect.gen({ self: this }, function* () { yield* prepare(); yield* Effect.tryPromise({ try: () => this.deps.api.get() }); });",
      ),
      optimisticInterruptible: logic(
        'const signal = this.signal; return Effect.tapError(Effect.gen({ self: this }, function* () { yield* Effect.tryPromise({ try: async () => { await this.deps.api.put(); }, catch: (error) => error }); yield* Effect.tryPromise({ try: () => this.deps.services.errorCapture.resolve("notes:save"), catch: (error) => error }); }), (failure) => !signal.aborted ? Effect.tryPromise({ try: () => this.deps.services.errorCapture.capture(failure), catch: (error) => error }) : Effect.void);',
      ),
      operationInterruptible:
        'function save({ deps, signal }: Context) { return Effect.gen(function* () { yield* saveRecord(deps, signal); yield* Effect.tryPromise({ try: () => deps.errors.resolve("notes:save") }); }); }',
      operationPostWrite:
        'function save(ctx: Pick<Context, "deps" | "inputs" | "signal">) { return Effect.uninterruptible(Effect.gen(function* () { yield* saveRecord(ctx.deps); yield* Effect.promise(() => ctx.inputs.onSaved()); })); }',
      operationEventPostWrite:
        'function save(ctx: Pick<Context, "deps" | "events" | "signal">) { return Effect.uninterruptible(Effect.gen(function* () { yield* saveRecord(ctx.deps); yield* Effect.promise(() => ctx.events.emit({})); })); }',
      afterSubmission: logic(
        "await this.plugins.saves.save(id, () => this.deps.api.put(value)); this.currentInputs.onSaved();",
      ),
      duringSubmission: logic(
        "return Effect.uninterruptible(Effect.gen({ self: this }, function* () { yield* save(); this.currentInputs.onSaved(); }));",
      ),
      effect: logic(
        "return Effect.flatMap(this.deps.api.read(), () => this.deps.api.readMore());",
      ),
      pipe: logic(
        "return read().pipe(Effect.tap(() => Effect.sync(() => this.events.emit({}))));",
      ),
      aliased:
        'import { Effect as E } from "effect";\n' +
        logic("return E.map(read(), () => this.currentInputs.onLoaded());"),
      operation:
        "function load({ deps, signal }: Context) { return Effect.flatMap(read(signal), () => deps.api.get()); }",
      named: logic(
        "const publish = () => this.events.emit({}); return read().then(publish);",
      ),
      shadow: logic(
        "const signal = this.signal; return read(signal).then(signal => { if (signal.aborted) return; this.events.emit({}); });",
      ),
      rejected: logic("return read().catch(() => this.events.emit({}));"),
      loop: logic("for await (const item of stream) this.events.emit(item);"),
      nested: logic(
        "await prepare(); return Effect.sync(() => this.events.emit({}));",
      ),
    },
    allowed: {
      read: logic(
        "const run = this.signal; return Effect.flatMap(read(), () => this.deps.api.get({ signal: run }));",
      ),
      sequenceRead: logic(
        "return Effect.andThen(read(), Effect.promise(task => this.deps.api.get({ signal: task })));",
      ),
      readSignal: logic(
        "return Effect.flatMap(read(), () => Effect.tryPromise({ try: task => this.deps.api.get({signal: task}) }));",
      ),
      completion: logic(
        "return Effect.uninterruptible(Effect.gen({ self: this }, function* () { yield* save(); yield* Effect.tryPromise({ try: () => this.deps.errors.resolve(id) }); }));",
      ),
      optimisticUninterruptible: logic(
        'const signal = this.signal; return Effect.tapError(Effect.uninterruptible(Effect.gen({ self: this }, function* () { yield* Effect.tryPromise({ try: async () => { await this.deps.api.put(); }, catch: (error) => error }); yield* Effect.tryPromise({ try: () => this.deps.services.errorCapture.resolve("notes:save"), catch: (error) => error }); })), (failure) => !signal.aborted ? Effect.tryPromise({ try: () => this.deps.services.errorCapture.capture(failure), catch: (error) => error }) : Effect.void);',
      ),
      operationCompletion:
        'function save(ctx: Pick<Context, "deps" | "signal">) { return Effect.uninterruptible(Effect.gen(function* () { yield* saveRecord(ctx.deps); yield* Effect.tryPromise({ try: () => ctx.deps.errors.resolve("notes:save") }); })); }',
      operationDestructuredCompletion:
        'function save({ deps, signal }: Context) { return Effect.uninterruptible(Effect.gen(function* () { yield* saveRecord(deps, signal); yield* Effect.tryPromise({ try: () => deps.errors.resolve("notes:save") }); })); }',
      command: logic(
        "const run = this.signal; await this.plugins.saves.save(id, () => this.deps.api.put(value)); if (run.aborted) return; this.currentInputs.onSaved();",
      ),
      submitted: logic(
        "const run = this.signal; return Effect.gen({ self: this }, function* () { yield* Effect.uninterruptible(this.deps.api.put(value)); if (run.aborted) return; this.events.emit({}); });",
      ),
      promise: logic(
        "const run = this.signal; return read(run).finally(() => { if (!run.aborted) this.events.emit({}); });",
      ),
      sync: logic("items.map(item => this.deps.cache.set(item));"),
    },
  });
});

test("strict mode requires the signal of the original run", async (context) => {
  await checkSignals(context, {
    strict: true,
    reported: {
      readAlias: logic("const {api} = this.deps; await prepare(); api.get();"),
      callbackAlias: logic(
        "const { onSaved: publish } = this.currentInputs; await read(); publish();",
      ),
      fresh: logic(
        "await read(); if (this.signal.aborted) return; this.events.emit({});",
      ),
      late: logic(
        "await read(); const run = this.signal; await again(); run.throwIfAborted(); this.events.emit({});",
      ),
      callback: logic(
        "return read().then(() => this.deps.api.get(this.signal));",
      ),
      getter:
        "async function load(ctx: Context) { await read(); if (ctx.getSignal().aborted) return; ctx.events.emit({}); }",
    },
    allowed: {
      run: logic(
        "const run = this.signal; await read(); if (run.aborted) return; this.events.emit({});",
      ),
      capturedGetter:
        "async function load(ctx: Context) { const run = ctx.getSignal(); await read(); if (run.aborted) return; ctx.events.emit({}); }",
      alias: logic(
        "const run = this.signal; await read(); const copy = run; this.deps.api.get(copy);",
      ),
      compareTrueStrict: logic(
        "const signal = this.signal; await read(); if (signal.aborted === true) return; this.events.emit({});",
      ),
      harmlessSpreadStrict: logic(
        'const signal = this.signal; await prepare(); await this.deps.api.get({ signal, ...{ method: "GET" } });',
      ),
    },
  });
});
