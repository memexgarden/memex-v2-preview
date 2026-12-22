// Behavior in a component or a hook is hard to find, and the Logic tests
// cannot reach it. A handler that is more than a few statements belongs in a
// method of the Logic, and the JSX calls that method. A short handler, such
// as `() => logic.save(id)`, can stay.
import { describeFile } from "./paths.ts";
import type {
  AstNode,
  JsxAttribute,
  Node,
  Rule,
  VariableDeclarator,
} from "./plugin-types.ts";
import {
  enclosingFunction,
  functionTypes,
  nameOf,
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
const MAXIMUM_STATEMENTS = 3;

const containsJsx = (node: AstNode) => {
  let found = false;
  walk(node, (child) => {
    if (found || functionTypes.has(child.type)) {
      return false;
    }
    if (child.type === "JSXElement" || child.type === "JSXFragment") {
      found = true;
    }
  });
  return found;
};

/** A render helper that gives JSX is part of render, not a handler. */
const returnsJsx = (fn: FunctionNode) => {
  const body = fn.body;
  if (!body) {
    return false;
  }
  if (body.type !== "BlockStatement") {
    return containsJsx(body);
  }
  let found = false;
  walk(body, (node) => {
    if (found || functionTypes.has(node.type)) {
      return false;
    }
    if (
      node.type === "ReturnStatement" &&
      node.argument &&
      containsJsx(node.argument)
    ) {
      found = true;
    }
  });
  return found;
};

const callsHook = (fn: FunctionNode) => {
  let found = false;
  walk(fn.body ?? fn, (node) => {
    if (found || functionTypes.has(node.type)) {
      return false;
    }
    const callee = node.type === "CallExpression" ? node.callee : undefined;
    const name =
      callee?.type === "MemberExpression"
        ? callee.property?.name
        : callee?.name;
    if (/^use[A-Z0-9]/.test(name ?? "")) {
      found = true;
    }
  });
  return found;
};

/** A hook by its name, or a component: a capitalized name, and it gives JSX or calls a hook. */
const isComponentOrHook = (fn: FunctionNode) => {
  const name = nameOf(fn) ?? "";
  return (
    /^use[A-Z0-9]/.test(name) ||
    (/^[A-Z]/.test(name) && (returnsJsx(fn) || callsHook(fn)))
  );
};

/** An await, a try, a loop, more than one if or switch, or more than three statements. */
const hasHandlerLogic = (fn: FunctionNode) => {
  let branches = 0;
  let statements = 0;
  let found = false;
  walk(fn.body ?? fn, (node) => {
    if (found) {
      return false;
    }
    if (
      node.type === "AwaitExpression" ||
      node.type === "TryStatement" ||
      loops.has(node.type)
    ) {
      found = true;
      return false;
    }
    if (node.type === "IfStatement" || node.type === "SwitchStatement") {
      branches += 1;
    }
    if (
      /Statement$|Declaration$/.test(node.type) &&
      node.type !== "BlockStatement" &&
      node.type !== "EmptyStatement"
    ) {
      statements += 1;
    }
  });
  return found || branches > 1 || statements > MAXIMUM_STATEMENTS;
};

export const renderHandlerLogic: Rule = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Handler logic belongs in a method of the Logic, not in a component or a hook.",
    },
    schema: [],
    messages: {
      handler:
        "This function has handler logic in a component or a hook: an await, a try, a loop, more than one if or switch, or more than three statements. Move it to a method of the Logic that owns the state. Give the method the values it needs as arguments, or through the `inputs` of useLogic, and let the JSX call `logic.method(args)`. See docs/agents/ui-logic.md.",
    },
  },
  create(context) {
    const file = describeFile(context.filename ?? context.getFilename());
    if (!file || file.isTestFile || !file.workspace.endsWith("/client")) {
      return {};
    }
    const owners = new WeakMap<Node, boolean>();
    const isOwner = (fn: FunctionNode) => {
      if (!owners.has(fn)) {
        owners.set(fn, isComponentOrHook(fn));
      }
      return owners.get(fn) === true;
    };
    const check = (fn: FunctionNode, node: Node) => {
      if (!returnsJsx(fn) && hasHandlerLogic(fn)) {
        context.report({ node, messageId: "handler" });
      }
    };

    return {
      VariableDeclarator(node: VariableDeclarator) {
        let init = unwrap(node.init);
        if (
          init?.type === "CallExpression" &&
          (init.callee?.name ?? init.callee?.property?.name) === "useCallback"
        ) {
          init = unwrap(init.arguments?.[0]);
        }
        if (
          (init?.type === "ArrowFunctionExpression" ||
            init?.type === "FunctionExpression") &&
          enclosingFunction(init) &&
          isOwner(enclosingFunction(init)!)
        ) {
          check(init, node.id);
        }
      },
      FunctionDeclaration(node: FunctionNode) {
        const owner = enclosingFunction(node);
        if (owner && isOwner(owner)) {
          check(node, node.id ?? node);
        }
      },
      JSXAttribute(node: JsxAttribute) {
        const name = node.name.name ?? "";
        const fn = unwrap(
          node.value?.type === "JSXExpressionContainer"
            ? node.value.expression
            : undefined,
        );
        if (!/^on[A-Z]/.test(name) || !fn || !functionTypes.has(fn.type)) {
          return;
        }
        let owner = enclosingFunction(fn);
        while (owner && !isOwner(owner)) {
          owner = enclosingFunction(owner);
        }
        if (owner) {
          check(fn, node);
        }
      },
    };
  },
};
