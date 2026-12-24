import test from "node:test";
import { checkSignals, logic } from "./logic-signal-fixture.ts";

const run = "const signal = this.signal;";
const stop = "if (signal.aborted) return;";
const publish = "this.events.emit({});";
const operation = (body: string) =>
  `async function load(ctx: Pick<Context, "deps" | "getSignal">) { ${body} }`;

const open = (body: string) =>
  `function open({ deps, getSignal, onFail }: Context) { ${body} }`;
const gen = (body: string) =>
  `Effect.gen({ self: this }, function* () { yield* prepare(); ${body} })`;
const withField = (field: string, body: string) =>
  `class NotesLogic extends Logic { ${field} async load() { ${body} } }\n`;
const plugin = (body: string) =>
  `class NotesPlugin extends LogicPlugin { async load() { ${body} } }\n`;

test("follows each wait on its own path to the call", async (context) => {
  await checkSignals(context, {
    reported: {
      branchContinues: logic(`if (ready) { await read(); } ${publish}`),
      branchReturnsSometimes: logic(
        `if (ready) { await read(); if (done) return; } ${publish}`,
      ),
      secondWait: logic(
        `if (ready) return await read(); await again(); ${publish}`,
      ),
      returnCaught: logic(
        `try { return await read(); } catch { log(); } ${publish}`,
      ),
      returnInCatch: logic(`try { return await read(); } catch { ${publish} }`),
      returnInFinally: logic(
        `try { return await read(); } finally { ${publish} }`,
      ),
      breakBeforeReturn: logic(
        `while (more()) { if (ready) { await read(); if (done) break; return; } } ${publish}`,
      ),
      continueBeforeReturn: logic(
        `for (const id of ids) { if (ready) { await read(); switch (id) { case 1: continue; } return; } } ${publish}`,
      ),
      labelBeforeReturn: logic(
        `all: for (const id of ids) { if (ready) { await read(); for (const x of xs) { if (x) break all; } return; } } ${publish}`,
      ),
      guardTooEarly: logic(
        `${run} if (ready) { ${stop} await read(); } ${publish}`,
      ),
      guardBeforeSecondWait: logic(
        `${run} if (ready) { await read(); ${stop} await again(); } ${publish}`,
      ),
      guardInOneBranch: logic(
        `${run} if (ready) { await read(); ${stop} } else { await again(); } ${publish}`,
      ),
      guardSkipped: logic(
        `${run} if (ready) { await read(); if (done) { ${stop} } } ${publish}`,
      ),
      guardAfterBreak: logic(
        `${run} while (more()) { await read(); if (done) break; ${stop} } ${publish}`,
      ),
      guardBreaks: logic(
        `${run} for (const id of ids) { await read(id); if (signal.aborted) break; } ${publish}`,
      ),
      guardContinues: logic(
        `${run} for (const id of ids) { if (id) { await read(id); if (signal.aborted) continue; } } ${publish}`,
      ),
      guardUnrelated: logic(
        `if (ready) { await read(); if (other.aborted) return; } ${publish}`,
      ),
      guardWhileRejected: logic(
        `${run} try { await read(); ${stop} } catch { log(); } ${publish}`,
      ),
      guardThrownAndCaught: logic(
        `${run} try { await read(); signal.throwIfAborted(); } catch { log(); } ${publish}`,
      ),
      outerWait: logic(
        `${run} await prepare(); return Effect.gen({ self: this }, function* () { if (ready) { yield* read(); ${stop} } ${publish} });`,
      ),
      loopTurn: logic(
        `${run} while (more()) { ${publish} await read(); if (done) continue; ${stop} }`,
      ),
      operation: operation(
        "const signal = ctx.getSignal(); if (ready) { await read(); } ctx.deps.cache.set(1);",
      ),
    },
    allowed: {
      branchReturns: logic(`if (ready) { return await read(); } ${publish}`),
      branchReturnsLater: logic(
        `if (ready) { await read(); log(); return; } ${publish}`,
      ),
      branchReturnsAfterLoop: logic(
        `if (ready) { await read(); for (const x of xs) { if (x) continue; log(); } return; } ${publish}`,
      ),
      branchReturnsAfterSwitch: logic(
        `if (ready) { await read(); switch (kind) { case 1: log(); break; } return; } ${publish}`,
      ),
      branchReturnsBare: logic(`if (ready) return await read(); ${publish}`),
      branchThrows: logic(
        `if (ready) { await read(); throw new Error("x"); } ${publish}`,
      ),
      returnAndCatchReturns: logic(
        `if (ready) { try { return await read(); } catch { return; } } ${publish}`,
      ),
      nestedGuard: logic(
        `${run} if (ready) { await read(); ${stop} } ${publish}`,
      ),
      nestedGuardInEachBranch: logic(
        `${run} if (ready) { await read(); ${stop} } else { await again(); ${stop} } ${publish}`,
      ),
      nestedGuardInLoop: logic(
        `${run} for (const id of ids) { await read(id); ${stop} } ${publish}`,
      ),
      nestedGuardAndCatch: logic(
        `${run} try { await read(); ${stop} } catch { ${stop} log(); } ${publish}`,
      ),
      nestedThrow: logic(
        `${run} if (ready) { await read(); signal.throwIfAborted(); } ${publish}`,
      ),
      loopTurnGuarded: logic(
        `${run} while (more()) { ${publish} await read(); ${stop} }`,
      ),
      operationNestedGuard: operation(
        `const signal = ctx.getSignal(); if (ready) { await read(); ${stop} } ctx.deps.cache.set(1);`,
      ),
    },
  });
});

test("takes a parameter in a Promise callback for the callback only", async (context) => {
  await checkSignals(context, {
    reported: {
      callback: open("read().catch(() => deps.cache.set(1));"),
      declared: open(
        "function report() { deps.cache.set(1); } read().catch(report);",
      ),
      constant: open(
        "const report = () => deps.cache.set(1); read().catch(report);",
      ),
    },
    allowed: {
      parameter: open("deps.cache.set(1); read().catch(onFail);"),
    },
  });
});

test("accepts a command only inside Effect.uninterruptible", async (context) => {
  const put =
    "yield* Effect.tryPromise({ try: () => this.deps.api.put(), catch: (error) => error });";
  await checkSignals(context, {
    reported: {
      otherPipe: logic(`return ${gen(put)}.pipe(Effect.asVoid);`),
      afterPipe: logic(
        `return ${gen("")}.pipe(Effect.uninterruptible, Effect.flatMap(() => Effect.promise(() => this.deps.api.put())));`,
      ),
      madeInterruptible: logic(
        `return ${gen(put)}.pipe(Effect.interruptible, Effect.uninterruptible);`,
      ),
      calledInterruptible: logic(
        `return Effect.uninterruptible(${gen(put)}.pipe(Effect.interruptible));`,
      ),
      otherLibrary: logic(`return ${gen(put)}.pipe(other.uninterruptible);`),
      builtByCallback: logic(
        `return ids.pipe(Effect.map(() => ${gen(put)}), Effect.uninterruptible);`,
      ),
      callbackInPipe: logic(
        `return ${gen("yield* Effect.promise(() => this.currentInputs.onSaved());")}.pipe(Effect.uninterruptible);`,
      ),
    },
    allowed: {
      piped: logic(`return ${gen(put)}.pipe(Effect.uninterruptible);`),
      pipedAfterOperator: logic(
        `return ${gen(put)}.pipe(Effect.tap(() => Effect.void), Effect.uninterruptible);`,
      ),
      pipedTwice: logic(
        `return ${gen(put)}.pipe(Effect.tap(() => Effect.void)).pipe(Effect.uninterruptible);`,
      ),
      wrappedPipe: logic(
        `return Effect.uninterruptible(${gen(put)}.pipe(Effect.tap(() => Effect.void)));`,
      ),
    },
  });
});

test("accepts a signal only from the owner or its request", async (context) => {
  const after = `await read(); ${stop} ${publish}`;
  const method = (type: string) =>
    `class NotesLogic extends Logic { async load(params: ${type}) { const { signal } = params; ${after} } }\n`;
  const start = `const signal = this.request.start(); ${after}`;
  await checkSignals(context, {
    reported: {
      startOfOther: withField("request = new Timer(this.signal);", start),
      startWithoutOwner: withField(
        "request = new LatestRequest(new AbortController().signal);",
        start,
      ),
      startOfUnknown: logic(start),
      startReassigned: withField(
        "request = new LatestRequest(() => this.signal); reset() { this.request = other; }",
        start,
      ),
      startReassignedByAlias: withField(
        "request = new LatestRequest(() => this.signal); reset() { const owner = this; owner.request = other; }",
        start,
      ),
      startReassignedByKey: withField(
        "request = new LatestRequest(() => this.signal); reset(key: string) { const owner = this; owner[key] = other; }",
        start,
      ),
      startOfInput: logic(
        `const signal = this.currentInputs.request.start(); ${after}`,
      ),
      localReassigned: logic(
        `let request = new LatestRequest(this.signal); request = other; const signal = request.start(); ${after}`,
      ),
      localInPattern: logic(
        `let request = new LatestRequest(this.signal); ({ request } = other); const signal = request.start(); ${after}`,
      ),
      localInLoop: logic(
        `let request = new LatestRequest(this.signal); for (request of others) { const signal = request.start(); ${after} }`,
      ),
      otherMethod: withField(
        "request = new LatestRequest(() => this.signal);",
        `const signal = this.request.cancel(); ${after}`,
      ),
      pluginOtherDependency: plugin(
        `const signal = this.deps.task.getSignal(); ${after}`,
      ),
      pluginProperty: plugin(`const signal = this.deps.signal; ${after}`),
      logicGetSignal: logic(`const signal = this.deps.getSignal(); ${after}`),
      parameterFlag: method("{ signal: boolean }"),
      parameterOptional: method("{ signal?: AbortSignal }"),
      parameterUnknown: method("Request"),
      parameterOtherKey: `class NotesLogic extends Logic { async load(params: { signal: AbortSignal; other: any }) { const { signal } = params.other; ${after} } }\n`,
      parameterCallback: logic(
        `subscribe(async (params: { signal: AbortSignal }) => { const { signal } = params; ${after} });`,
      ),
    },
    allowed: {
      otherFieldByKey: withField(
        "request = new LatestRequest(() => this.signal); put(id: string) { this.items[id] = other; }",
        start,
      ),
      startOfRequest: withField(
        "request = new LatestRequest(() => this.signal);",
        start,
      ),
      startOfSignal: withField(
        "private readonly request = new LatestRequest(this.signal);",
        start,
      ),
      startRenewed: withField(
        "request = new LatestRequest(this.signal); reset() { this.request = new LatestRequest(this.signal); }",
        start,
      ),
      startOfLocal: logic(
        `const request = new LatestRequest(this.signal); const signal = request.start(); ${after}`,
      ),
      startInOperation:
        'function create(ctx: Pick<Context, "deps" | "getSignal">) { let request = new LatestRequest(ctx.getSignal()); return { reset() { request = new LatestRequest(ctx.getSignal()); }, async load() { const signal = request.start(); await read(); if (signal.aborted) return; ctx.deps.cache.set(1); } }; }',
      pluginGetSignal: plugin(`const signal = this.deps.getSignal(); ${after}`),
      parameterObject: method("{ id: string; signal: AbortSignal }"),
      parameterNamed: `interface Params { signal: AbortSignal }\n${method("Params")}`,
      parameterMember: `class NotesLogic extends Logic { async load(params: { signal: AbortSignal }) { await read(); if (params.signal.aborted) return; ${publish} } }\n`,
    },
  });
});
