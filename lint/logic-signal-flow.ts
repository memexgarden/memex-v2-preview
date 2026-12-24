import {
  definitionOf,
  keyOf,
  memberName,
  memberPath,
  type SourceCode,
} from "./logic-operations.ts";
import type {
  AstNode,
  CallExpression,
  Node,
  ImportDeclaration,
} from "./plugin-types.ts";
import {
  enclosingFunction,
  functionTypes,
  unwrap,
  walk,
  type FunctionNode,
} from "./react-render.ts";
import {
  childOf,
  commonOwner,
  leaves,
  statementsOf,
  stopsBefore,
} from "./logic-signal-paths.ts";

const loops = new Set([
  "ForStatement",
  "ForInStatement",
  "ForOfStatement",
  "WhileStatement",
  "DoWhileStatement",
]);
const promiseCallbacks = new Set(["then", "catch", "finally"]);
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

/** Whether only one of the two nodes runs: they are in two branches of one if, `? :`, or switch. */
const exclusive = (a: Node, b: Node) => {
  const owner = commonOwner(a, b);
  if (!owner) {
    return false;
  }
  const first = childOf(a, owner);
  const second = childOf(b, owner);
  if (owner.type === "IfStatement" || owner.type === "ConditionalExpression") {
    const { test } = owner as AstNode & { test?: AstNode };
    return first !== second && first !== test && second !== test;
  }
  if (
    owner.type === "SwitchStatement" &&
    first !== second &&
    first.type === "SwitchCase" &&
    second.type === "SwitchCase"
  ) {
    const cases = (owner as Node & { cases?: Node[] }).cases ?? [];
    const start = cases.indexOf(first);
    const end = cases.indexOf(second);
    if (start === -1 || end === -1) {
      return false;
    }
    return cases
      .slice(Math.min(start, end), Math.max(start, end))
      .some((branch) =>
        ((branch as Node & { consequent?: Node[] }).consequent ?? []).some(
          exits,
        ),
      );
  }
  return false;
};

const effectCallbacks = new Set([
  "map",
  "flatMap",
  "tap",
  "tapError",
  "tapCause",
  "mapError",
  "andThen",
  "catch",
  "catchCause",
  "catchTag",
  "match",
  "matchEffect",
  "onExit",
]);

interface Condition extends AstNode {
  operator?: string;
  test?: AstNode;
}

const exits = (node?: Node): boolean => {
  if (node?.type === "BlockStatement") {
    const block: Node & { body?: Node[] } = node;
    return exits(block.body?.at(-1));
  }
  return (
    node?.type === "ReturnStatement" ||
    node?.type === "ThrowStatement" ||
    node?.type === "BreakStatement" ||
    node?.type === "ContinueStatement"
  );
};

type IsSignal = (node?: AstNode) => boolean;

const isBooleanLiteral = (
  node: AstNode | null | undefined,
): node is AstNode & { value: boolean } =>
  node?.type === "Literal" && typeof node.value === "boolean";

// A true conjunction or a false disjunction proves both operands.
// The other two cases can skip the signal check altogether.
function active(
  test: Condition | undefined,
  truth: boolean,
  isSignal: IsSignal,
): boolean {
  const node: Condition | undefined | null = unwrap(test);
  if (node?.type === "UnaryExpression" && node.operator === "!") {
    return active(node.argument ?? undefined, !truth, isSignal);
  }
  if (
    node?.type === "LogicalExpression" &&
    node.operator === (truth ? "&&" : "||")
  ) {
    return (
      active(node.left, truth, isSignal) || active(node.right, truth, isSignal)
    );
  }
  if (
    node?.type === "BinaryExpression" &&
    (node.operator === "===" ||
      node.operator === "!==" ||
      node.operator === "==" ||
      node.operator === "!=")
  ) {
    const left = unwrap(node.left);
    const right = unwrap(node.right);
    const literal = isBooleanLiteral(left)
      ? left
      : isBooleanLiteral(right)
        ? right
        : undefined;
    const other = literal === left ? right : left;
    // A LogicalExpression can evaluate to a non-boolean value, so comparing it
    // to a boolean literal does not prove the signal state.
    if (literal && other && other.type !== "LogicalExpression") {
      const same =
        (node.operator === "===" || node.operator === "==") === literal.value;
      return active(other, same ? truth : !truth, isSignal);
    }
  }
  return (
    !truth &&
    node?.type === "MemberExpression" &&
    memberName(node) === "aborted" &&
    isSignal(node.object)
  );
}

function guards(
  statement: Condition,
  isSignal: IsSignal,
  isExit: (node?: Node) => boolean = exits,
) {
  if (statement.type === "IfStatement") {
    return (
      (isExit(statement.consequent) &&
        active(statement.test, false, isSignal)) ||
      (isExit(statement.alternate) && active(statement.test, true, isSignal))
    );
  }
  const call = unwrap(statement.expression);
  return (
    statement.type === "ExpressionStatement" &&
    call?.type === "CallExpression" &&
    call.callee?.type === "MemberExpression" &&
    memberName(call.callee) === "throwIfAborted" &&
    isSignal(call.callee.object)
  );
}

function guarded(node: Node, since: number, isSignal: IsSignal) {
  let child = node;
  for (
    let parent = node.parent;
    parent && !functionTypes.has(parent.type);
    parent = parent.parent
  ) {
    const statements = statementsOf(parent);
    if (statements) {
      if (
        statements.some(
          (statement) =>
            range(statement)[0] >= since &&
            range(statement)[1] <= range(child)[0] &&
            guards(statement, isSignal),
        )
      ) {
        return true;
      }
    } else if (range(parent)[0] >= since) {
      const condition: Condition = parent;
      if (
        condition.type === "LogicalExpression" &&
        condition.right === child &&
        (condition.operator === "&&" || condition.operator === "||") &&
        active(condition.left, condition.operator === "&&", isSignal)
      ) {
        return true;
      }
      if (
        (child === condition.consequent ||
          child === condition.alternate ||
          (child === condition.body &&
            (condition.type === "WhileStatement" ||
              condition.type === "ForStatement"))) &&
        active(condition.test, child !== condition.alternate, isSignal)
      ) {
        return true;
      }
    }
    child = parent;
  }
  return false;
}

function factoryCall(fn: Node) {
  let parent: AstNode | undefined = fn.parent;
  if (parent?.type === "Property" && keyOf(parent) === "try") {
    parent = parent.parent?.parent;
  }
  return parent?.type === "CallExpression" ? parent : undefined;
}

export function signalFlow(source: SourceCode) {
  const libraries = new Set<string>();
  const effects = new Set(["Effect"]);
  const methods = new Map<string, string>();
  const continuations = new Set<Node>();
  const waits = new Map<Node, AstNode[]>();

  function readImport(node: ImportDeclaration) {
    const module = node.source.value;
    if (module !== "effect" && module !== "effect/Effect") {
      return;
    }
    for (const spec of node.specifiers) {
      const name = spec.local?.name;
      if (!name) {
        continue;
      }
      if (module === "effect" && spec.type === "ImportNamespaceSpecifier") {
        libraries.add(name);
      } else if (
        (module === "effect" && spec.imported?.name === "Effect") ||
        (module === "effect/Effect" && spec.type === "ImportNamespaceSpecifier")
      ) {
        effects.add(name);
      } else if (module === "effect/Effect" && spec.imported?.name) {
        methods.set(name, spec.imported.name);
      }
    }
  }

  function effectMethod(callee?: AstNode) {
    if (!callee) {
      return undefined;
    }
    const { root, keys } = memberPath(source, callee);
    const name = root?.name;
    if (!name) {
      return undefined;
    }
    if (!keys.length) {
      return methods.get(name);
    }
    if (keys.length === 1 && effects.has(name)) {
      return keys[0];
    }
    if (keys.length === 2 && libraries.has(name) && keys[0] === "Effect") {
      return keys[1];
    }
    return undefined;
  }

  function addCallback(value: AstNode, seen = new Set<Node>()) {
    const node = unwrap(value);
    if (!node || seen.has(node)) {
      return;
    }
    seen.add(node);
    if (functionTypes.has(node.type)) {
      continuations.add(node);
    } else if (node.type === "Identifier") {
      const def = definitionOf(source, node);
      // The function of a parameter receives the callback and is not one.
      if (def?.type === "Parameter") {
        return;
      }
      if (def?.node.type === "FunctionDeclaration") {
        continuations.add(def.node);
      }
      if (def?.node.init) {
        addCallback(def.node.init, seen);
      }
    } else if (node.type === "CallExpression" && effectMethod(node.callee)) {
      const factory = node.arguments?.at(-1);
      if (factory) {
        addCallback(factory, seen);
      }
    } else if (node.type === "ObjectExpression") {
      for (const property of node.properties ?? []) {
        if (property.value) {
          addCallback(property.value, seen);
        }
      }
    }
  }

  function readCall(call: CallExpression) {
    const callee = unwrap(call.callee);
    const method = effectMethod(callee ?? undefined);
    if (method && effectCallbacks.has(method)) {
      const last = call.arguments.at(-1);
      if (last) {
        addCallback(last);
      }
    } else if (
      callee?.type === "MemberExpression" &&
      promiseCallbacks.has(memberName(callee))
    ) {
      for (const argument of call.arguments) {
        addCallback(argument);
      }
    }
  }

  /**
   * Whether the call can run after a wait of its own function with no check of
   * the signal in between, or `undefined` when no wait can run on to the call.
   */
  function openAfterWait(node: Node, fn: FunctionNode, isSignal: IsSignal) {
    if (!waits.has(fn)) {
      waits.set(fn, ownNodes(fn).filter(isWait));
    }
    const isGuard = (statement: Node) => guards(statement, isSignal, leaves);
    const starts = continuations.has(fn) ? [range(fn)[0]] : [];
    let checked = false;
    const add = (wait: Node, owner: Node | undefined, start: number) => {
      if (owner && stopsBefore(wait, owner, isGuard)) {
        return;
      }
      starts.push(start);
    };
    for (const wait of waits.get(fn) ?? []) {
      // The callee also waits for an argument such as emit(await read()).
      const inCall =
        node.type === "CallExpression" &&
        range(wait)[0] > range(node)[0] &&
        range(wait)[1] < range(node)[1];
      if (inCall) {
        starts.push(range(wait)[1]);
      } else if (range(wait)[1] <= range(node)[0] && !exclusive(wait, node)) {
        add(wait, commonOwner(wait, node), range(wait)[1]);
      }
      if (wait.type === "ForOfStatement" && childOf(node, wait) === wait.body) {
        starts.push(range(wait)[0]);
      }
      // A wait later in a loop runs before the next turn reaches the call.
      if (range(wait)[0] >= range(node)[1]) {
        for (
          let owner = node.parent;
          owner && owner !== fn;
          owner = owner.parent
        ) {
          if (loops.has(owner.type) && range(wait)[1] <= range(owner)[1]) {
            add(wait, owner, range(owner)[0]);
            break;
          }
        }
      }
    }
    for (const start of starts) {
      if (!guarded(node, start, isSignal)) {
        return true;
      }
      checked = true;
    }
    return checked ? false : undefined;
  }

  function factoryMethod(fn: Node) {
    return effectMethod(factoryCall(fn)?.callee);
  }

  /**
   * Whether `uninterruptible(effect)` or `effect.pipe(uninterruptible)` wraps
   * the effect itself. Only operators that add a callback can come between.
   */
  function isUninterruptible(effect: Node) {
    for (let node = effect; ;) {
      const parent: AstNode | undefined = node.parent;
      if (parent?.type === "CallExpression") {
        return (
          parent.arguments?.[0] === node &&
          effectMethod(parent.callee) === "uninterruptible"
        );
      }
      const pipe: AstNode | undefined = parent?.parent;
      if (
        parent?.type !== "MemberExpression" ||
        parent.object !== node ||
        memberName(parent) !== "pipe" ||
        pipe?.type !== "CallExpression" ||
        pipe.callee !== parent
      ) {
        return false;
      }
      for (const operator of pipe.arguments ?? []) {
        if (effectMethod(operator) === "uninterruptible") {
          return true;
        }
        const method =
          operator.type === "CallExpression" && effectMethod(operator.callee);
        if (!method || !effectCallbacks.has(method)) {
          return false;
        }
      }
      node = pipe;
    }
  }

  function inheritsWait(fn: Node, dependency: boolean) {
    const method = factoryMethod(fn);
    if (method === "sync" || method === "suspend" || method === "gen") {
      return true;
    }
    if (method !== "promise" && method !== "tryPromise") {
      return false;
    }
    if (!dependency) {
      return true;
    }
    // A command can finish a submitted write in a directly yielded Promise
    // inside uninterruptible(gen(...)). Keep checking waits inside that
    // Promise, and calls before submission or after the command.
    const generator = enclosingFunction(fn);
    return !(
      generator?.parent &&
      factoryMethod(generator) === "gen" &&
      isUninterruptible(generator.parent) &&
      factoryCall(fn)?.parent?.type === "YieldExpression"
    );
  }

  // A nested factory, e.g. Effect.sync inside flatMap, inherits the wait.
  function unguarded(
    node: Node,
    isSignal: IsSignal,
    dependency = false,
  ): boolean {
    const fn = enclosingFunction(node);
    if (!fn) {
      return false;
    }
    const open = openAfterWait(node, fn, isSignal);
    if (open !== undefined) {
      return open;
    }
    return (
      inheritsWait(fn, dependency) &&
      unguarded(fn, isSignal, dependency) &&
      !guarded(node, range(fn)[0], isSignal)
    );
  }

  return { readImport, readCall, factoryMethod, continuations, unguarded };
}
