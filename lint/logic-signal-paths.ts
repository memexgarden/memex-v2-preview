// Which waits of a function can run on to a call. A wait does not count when
// each way out of its branch leaves the function or checks the signal first.
import type { AstNode, Node } from "./plugin-types.ts";
import { functionTypes, walk } from "./react-render.ts";

interface Conditional extends Node {
  test?: Node;
  consequent?: Node | null;
  alternate?: Node | null;
}

interface TryStatement extends Node {
  block?: Node;
  handler?: (Node & { body?: Node }) | null;
  finalizer?: Node | null;
}

/** Whether the statement checks the signal and leaves the function on abort. */
type IsGuard = (statement: Node) => boolean;

/** The statements that a block or a case runs in order. */
export const statementsOf = (node?: Node | null): Node[] | undefined => {
  if (node?.type === "BlockStatement") {
    return (node as Node & { body?: Node[] }).body;
  }
  return node?.type === "SwitchCase"
    ? (node as Node & { consequent?: Node[] }).consequent
    : undefined;
};

/** The child of `owner` that holds `node`. */
export const childOf = (node: Node, owner: Node) => {
  let current = node;
  while (current.parent && current.parent !== owner) {
    current = current.parent;
  }
  return current;
};

/** The nearest node that holds both nodes. */
export const commonOwner = (a: Node, b: Node) => {
  const ancestors = new Set<Node>();
  for (let node = a.parent; node; node = node.parent) {
    ancestors.add(node);
  }
  let owner = b.parent;
  while (owner && !ancestors.has(owner)) {
    owner = owner.parent;
  }
  return owner;
};

const loops = new Set([
  "DoWhileStatement",
  "ForInStatement",
  "ForOfStatement",
  "ForStatement",
  "WhileStatement",
]);

/** Whether a `break` or `continue` in the node can skip the statements after it. */
const jumps = (node: Node) => {
  let found = false;
  walk(node as AstNode, (part) => {
    const breaks = part.type === "BreakStatement";
    if (breaks || part.type === "ContinueStatement") {
      const endsIn = ({ type }: Node) =>
        loops.has(type) || (breaks && type === "SwitchStatement");
      let target: Node | undefined = part;
      while (target && target !== node && !endsIn(target)) {
        target = target.parent;
      }
      // A label can name a statement around the node.
      found ||=
        Boolean((part as AstNode & { label?: Node }).label) ||
        !target ||
        !endsIn(target);
    }
    return !found && !functionTypes.has(part.type);
  });
  return found;
};

/** Whether running the statement always leaves the function. */
export const leaves = (node?: Node | null): boolean => {
  if (node?.type === "IfStatement") {
    const { consequent, alternate }: Conditional = node;
    return leaves(consequent) && leaves(alternate);
  }
  return (
    node?.type === "ReturnStatement" ||
    node?.type === "ThrowStatement" ||
    (node?.type === "BlockStatement" &&
      stops(statementsOf(node) ?? [], () => false))
  );
};

/** Whether running the statements in order always reaches an exit or a guard. */
function stops(statements: Node[], isGuard: IsGuard): boolean {
  for (const statement of statements) {
    if (leaves(statement) || isGuard(statement)) {
      return true;
    }
    if (jumps(statement)) {
      return false;
    }
  }
  return false;
}

/**
 * Whether code after the wait always leaves the function or checks the signal
 * before it runs on from `owner`, a node around the wait.
 */
export function stopsBefore(wait: Node, owner: Node, isGuard: IsGuard) {
  // A failed wait in `try` runs on to `catch` and `finally`.
  if (owner.type === "TryStatement") {
    return false;
  }
  let stopped = false;
  let child = wait;
  for (
    let parent = wait.parent;
    parent && parent !== owner;
    parent = parent.parent
  ) {
    const statements = statementsOf(parent);
    if (leaves(child)) {
      stopped = true;
    } else if (!stopped && statements?.includes(child)) {
      stopped =
        !jumps(child) &&
        stops(statements.slice(statements.indexOf(child) + 1), isGuard);
    }
    if (parent.type === "TryStatement") {
      const { block, handler, finalizer }: TryStatement = parent;
      if (
        (child === block &&
          handler &&
          !stops(statementsOf(handler.body) ?? [], isGuard)) ||
        (finalizer && jumps(finalizer))
      ) {
        stopped = false;
      }
    }
    child = parent;
  }
  return stopped || leaves(child);
}
