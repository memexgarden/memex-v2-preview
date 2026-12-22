// Helpers of the rules that must know whether code runs while a component or
// a hook renders. The rules have no types, so they find a component or a hook
// by its name, as React does.
import type { AstNode, Node, VariableDeclarator } from "./plugin-types.ts";

export interface FunctionNode extends AstNode {
  id?: AstNode | null;
  params?: AstNode[];
  body?: AstNode;
  async?: boolean;
}

export const functionTypes = new Set([
  "ArrowFunctionExpression",
  "FunctionExpression",
  "FunctionDeclaration",
]);

const typeWrappers = new Set([
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "TSTypeAssertion",
  "ParenthesizedExpression",
]);

// A callback of these array methods runs while the component renders.
const renderCallbacks = new Set([
  "every",
  "filter",
  "find",
  "findIndex",
  "findLast",
  "findLastIndex",
  "flatMap",
  "forEach",
  "map",
  "reduce",
  "some",
  "sort",
  "toSorted",
]);

const renderName = /^(?:[A-Z]|use[A-Z0-9])/;

/** The expression without `as`, `satisfies`, `!`, or parentheses around it. */
export const unwrap = (node: AstNode | null | undefined) => {
  while (node && typeWrappers.has(node.type)) {
    node = node.expression;
  }
  return node;
};

const skippedKeys = new Set(["parent", "loc", "range", "start", "end"]);

/**
 * Visit `node` and each node below it, in source order. When `enter` returns
 * false, the walk skips the children of that node.
 */
export function walk(
  node: AstNode,
  enter: (node: AstNode) => boolean | void,
): void {
  if (enter(node) === false) {
    return;
  }
  for (const [key, child] of Object.entries(node)) {
    if (skippedKeys.has(key) || !child || typeof child !== "object") {
      continue;
    }
    for (const item of Array.isArray(child) ? child : [child]) {
      if (item && typeof (item as AstNode).type === "string") {
        walk(item as AstNode, enter);
      }
    }
  }
}

export const enclosingFunction = (node: Node): FunctionNode | undefined => {
  let current = node.parent;
  while (current && !functionTypes.has(current.type)) {
    current = current.parent;
  }
  return (current ?? undefined) as FunctionNode | undefined;
};

const isRenderCallback = (fn: FunctionNode) => {
  const call = fn.parent as AstNode | undefined;
  return (
    call?.type === "CallExpression" &&
    call.arguments?.includes(fn) === true &&
    call.callee?.type === "MemberExpression" &&
    renderCallbacks.has(call.callee.property?.name ?? "")
  );
};

/**
 * The name of a function: its own name, or the name of the variable that
 * holds it. `memo(...)` and `forwardRef(...)` take the component as their
 * argument.
 */
export const nameOf = (fn: FunctionNode): string | undefined => {
  if (fn.id?.name) {
    return fn.id.name;
  }
  let holder = unwrapParent(fn);
  if (holder?.type === "CallExpression") {
    holder = unwrapParent(holder);
  }
  return holder?.type === "VariableDeclarator"
    ? (holder as VariableDeclarator).id.name
    : undefined;
};

const unwrapParent = (node: Node) => {
  let parent = node.parent;
  while (parent && typeWrappers.has(parent.type)) {
    parent = parent.parent;
  }
  return parent;
};

/** The component or hook whose render runs `node`, if any. */
const renderFunction = (node: Node): FunctionNode | undefined => {
  let fn = enclosingFunction(node);
  while (fn && isRenderCallback(fn)) {
    fn = enclosingFunction(fn);
  }
  return fn && renderName.test(nameOf(fn) ?? "") ? fn : undefined;
};

export const runsInRender = (node: Node) => renderFunction(node) !== undefined;
