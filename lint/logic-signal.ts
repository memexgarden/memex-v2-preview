// Cleanup of a Logic aborts `this.signal`, and `setState` does nothing after
// that. But async code that waits at an `await` still runs on when the wait
// ends. When it then writes outside the Logic, the write happens for a page
// that is closed: a cache write, a new request, an event, a call of an input
// callback, or a navigation. So after an `await` or `yield*`, such a call must come after
// a check of the signal, or take the signal itself.
import { currentFile } from "./architecture-shared.ts";
import { isLogicClassName, isLogicName } from "./logic-classes.ts";
import type { AstNode, CallExpression, Node, Rule } from "./plugin-types.ts";
import {
  enclosingFunction,
  functionTypes,
  unwrap,
  walk,
  type FunctionNode,
} from "./react-render.ts";

const loops = new Set([
  "ForStatement",
  "ForInStatement",
  "ForOfStatement",
  "WhileStatement",
  "DoWhileStatement",
]);
const promiseCallbacks = new Set(["then", "catch", "finally"]);
const navigation: Record<string, Set<string>> = {
  location: new Set(["assign", "replace", "reload"]),
  history: new Set(["back", "forward", "go", "pushState", "replaceState"]),
};

interface Scope {
  set: Map<string, { defs: { node: { init?: AstNode | null } }[] }>;
  upper: Scope | null;
}

interface ScopeContext {
  sourceCode: { text: string; getScope(node: AstNode): Scope };
}

interface ClassNode extends AstNode {
  superClass?: AstNode | null;
}

/** The names of a member chain from its root, such as `this.deps.api.get`. */
const chainOf = (callee: AstNode | undefined) => {
  const names: string[] = [];
  let node = unwrap(callee);
  while (node?.type === "MemberExpression") {
    names.unshift(node.computed ? "[]" : (node.property?.name ?? ""));
    node = unwrap(node.object);
  }
  names.unshift(
    node?.type === "ThisExpression" ? "this" : (node?.name ?? "[]"),
  );
  return names;
};

const range = (node: Node) => node.range ?? [0, 0];

/** The nodes of the function's own body, without nested functions. */
const ownNodes = (fn: FunctionNode) => {
  const nodes: AstNode[] = [];
  if (fn.body) {
    walk(fn.body, (node) => {
      if (functionTypes.has(node.type)) {
        return false;
      }
      nodes.push(node);
    });
  }
  return nodes;
};

const isWait = (node: AstNode) =>
  node.type === "AwaitExpression" ||
  (node.type === "YieldExpression" &&
    (node as { delegate?: boolean }).delegate) ||
  (node.type === "ForOfStatement" && (node as { await?: boolean }).await);

const isGuard = (node: AstNode) =>
  (node.type === "MemberExpression" &&
    !node.computed &&
    node.property?.name === "aborted") ||
  (node.type === "CallExpression" &&
    node.callee?.type === "MemberExpression" &&
    node.callee.property?.name === "throwIfAborted");

const holdsSignal = (expression: AstNode) => {
  let found = false;
  walk(expression, (node) => {
    if (
      (node.type === "Identifier" && node.name === "signal") ||
      (node.type === "MemberExpression" &&
        node.object?.type === "ThisExpression" &&
        node.property?.name === "signal")
    ) {
      found = true;
    }
    return !found;
  });
  return found;
};

/** The child of `owner` that holds `node`. */
const childOf = (node: Node, owner: Node) => {
  let current = node;
  while (current.parent && current.parent !== owner) {
    current = current.parent;
  }
  return current;
};

/** Whether only one of the two nodes runs: they are in two branches of one if, `? :`, or switch. */
const exclusive = (a: Node, b: Node) => {
  const ancestors = new Set<Node>();
  for (let node = a.parent; node; node = node.parent) {
    ancestors.add(node);
  }
  let owner = b.parent;
  while (owner && !ancestors.has(owner)) {
    owner = owner.parent;
  }
  if (!owner) {
    return false;
  }
  const first = childOf(a, owner);
  const second = childOf(b, owner);
  if (owner.type === "IfStatement" || owner.type === "ConditionalExpression") {
    const { test } = owner as AstNode & { test?: AstNode };
    return first !== second && first !== test && second !== test;
  }
  return (
    owner.type === "SwitchStatement" &&
    first !== second &&
    first.type === "SwitchCase" &&
    second.type === "SwitchCase"
  );
};

const isPromiseCallback = (fn: FunctionNode) => {
  const call = fn.parent as AstNode | undefined;
  return (
    call?.type === "CallExpression" &&
    call.arguments?.includes(fn) === true &&
    call.callee?.type === "MemberExpression" &&
    promiseCallbacks.has(call.callee.property?.name ?? "")
  );
};

/** Whether a wait runs before the call, with no check of the signal between them. */
const unguarded = (call: CallExpression) => {
  const fn = enclosingFunction(call);
  if (!fn) {
    return false;
  }
  const [start] = range(call);
  const nodes = ownNodes(fn);
  const waits = nodes.filter(isWait);
  let windowStart = isPromiseCallback(fn) ? range(fn)[0] : -1;
  for (const wait of waits) {
    if (range(wait)[1] <= start && !exclusive(wait, call)) {
      windowStart = Math.max(windowStart, range(wait)[1]);
    }
  }
  // A wait later in a loop runs before the next turn reaches the call.
  for (let node = call.parent; node && node !== fn; node = node.parent) {
    if (
      loops.has(node.type) &&
      waits.some(
        (wait) =>
          range(wait)[0] >= range(call)[1] && range(wait)[1] <= range(node!)[1],
      )
    ) {
      windowStart = Math.max(windowStart, range(node)[0]);
    }
  }
  if (windowStart === -1) {
    return false;
  }
  return !nodes.some(
    (node) =>
      isGuard(node) &&
      !exclusive(node, call) &&
      range(node)[0] >= windowStart &&
      range(node)[0] < start,
  );
};

export const logicSignal: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "After a wait, a UI Logic checks its signal before it writes outside the Logic.",
    },
    schema: [],
    messages: {
      signal:
        "This call writes outside the Logic after an `await` or `yield*`, and nothing checks `this.signal` between them. When the Logic is cleaned up during the wait, setState does nothing, but this call still runs for a closed page. Keep `this.signal` in a constant before the wait, because a restart replaces it, and check `if (signal.aborted) return;` or call `signal.throwIfAborted()` after the wait, or pass the signal to this call. When the call must run also after cleanup, disable the rule on this line and give the reason. See docs/agents/ui-logic.md.",
    },
  },
  create(context) {
    const file = currentFile(context);
    if (!file || file.isTest || !file.workspace.endsWith("/client")) {
      return {};
    }
    const { sourceCode } = context as unknown as ScopeContext;
    const source = {
      filename: context.filename ?? context.getFilename(),
      text: sourceCode.text,
    };
    const logicNames = new Map<string, boolean>();
    const calls: CallExpression[] = [];
    // `const { onSaved } = this.currentInputs`.
    const inputCallbacks = new Set<string>();

    const isLogicClass = (node: ClassNode) => {
      const name =
        node.superClass?.type === "Identifier" && node.superClass.name;
      if (!name) {
        return false;
      }
      // Only a UI Logic has a page that closes, so a background Logic with a
      // base class of the project stays outside the rule.
      const isLogic =
        logicNames.get(name) ??
        (isLogicName(name) ||
          (file.role === "ui" && isLogicClassName(source, name)));
      logicNames.set(name, isLogic);
      return isLogic;
    };
    const inLogicClass = (node: Node) => {
      let current = node.parent;
      while (
        current &&
        current.type !== "ClassDeclaration" &&
        current.type !== "ClassExpression"
      ) {
        current = current.parent;
      }
      return current ? isLogicClass(current as ClassNode) : false;
    };

    const writesOutside = (call: CallExpression) => {
      const chain = chainOf(call.callee);
      const [root, first, second] = chain;
      if (root === "this") {
        return (
          first === "deps" ||
          first === "currentInputs" ||
          (first === "events" &&
            (second === "emit" || second === "emitDetached"))
        );
      }
      if (root === "window") {
        return (
          first === "open" ||
          (navigation[first ?? ""]?.has(second ?? "") ?? false)
        );
      }
      if (chain.length === 1) {
        return inputCallbacks.has(root ?? "");
      }
      return navigation[root ?? ""]?.has(first ?? "") ?? false;
    };

    // `const options = { init: { signal: this.signal } }; api.get(options)`.
    const passesSignal = (call: CallExpression) =>
      call.arguments.some((argument) => {
        if (holdsSignal(argument)) {
          return true;
        }
        if (argument.type !== "Identifier") {
          return false;
        }
        for (
          let scope: Scope | null = sourceCode.getScope(argument);
          scope;
          scope = scope.upper
        ) {
          const variable = scope.set.get(argument.name ?? "");
          if (variable) {
            // Only an options object, not a value that a call with the
            // signal gave.
            const init = unwrap(variable.defs[0]?.node.init);
            return (
              variable.defs.length === 1 &&
              init?.type === "ObjectExpression" &&
              holdsSignal(init)
            );
          }
        }
        return false;
      });

    return {
      ClassDeclaration(node) {
        if (node.id?.name && isLogicClass(node as ClassNode)) {
          logicNames.set(node.id.name, true);
        }
      },
      VariableDeclarator(node) {
        const init = unwrap(node.init);
        if (
          node.id.type === "ObjectPattern" &&
          init?.type === "MemberExpression" &&
          init.object?.type === "ThisExpression" &&
          init.property?.name === "currentInputs"
        ) {
          for (const property of node.id.properties ?? []) {
            const value = property.value;
            if (value?.type === "Identifier" && value.name) {
              inputCallbacks.add(value.name);
            }
          }
        }
      },
      CallExpression(node) {
        calls.push(node);
      },
      "Program:exit"() {
        for (const call of calls) {
          if (
            inLogicClass(call) &&
            writesOutside(call) &&
            !passesSignal(call) &&
            unguarded(call)
          ) {
            context.report({ node: call, messageId: "signal" });
          }
        }
      },
    };
  },
};
