// Calls that give a signal of the owner: `start()` of a `LatestRequest` that
// follows the signal of the owner, and `this.deps.getSignal()` in a plugin.
import {
  definitionOf,
  keyOf,
  memberName,
  memberPath,
  type SourceCode,
} from "./logic-operations.ts";
import type { AstNode, Node } from "./plugin-types.ts";
import { functionTypes, unwrap, walk } from "./react-render.ts";

type MaybeNode = AstNode | null | undefined;

const enclosingClass = (node: Node) => {
  let current = node.parent;
  while (current && !current.type.startsWith("Class")) {
    current = current.parent;
  }
  // `ClassBody` is the first match, and the class is its parent.
  return current?.parent as AstNode | undefined;
};

const writes = new Set([
  "AssignmentExpression",
  "UpdateExpression",
  "ForInStatement",
  "ForOfStatement",
]);

/** The values that code below `scope` assigns to a target that `matches` finds. */
const assignedValues = (
  scope: Node,
  matches: (target: AstNode) => boolean,
): MaybeNode[] => {
  const found: MaybeNode[] = [];
  walk(scope as AstNode, (node) => {
    const target = node.type === "UpdateExpression" ? node.argument : node.left;
    if (!writes.has(node.type) || !target) {
      return;
    }
    // A pattern such as `({ request } = other)` holds its targets.
    walk(target, (part) => {
      if (matches(part)) {
        found.push(part === unwrap(target) ? node.right : undefined);
      }
    });
  });
  return found;
};

export const signalRequests = (
  source: SourceCode,
  isOwnerSignal: (node: AstNode) => boolean,
) => {
  const known = new Map<Node, boolean>();

  const isRequest = (expression: MaybeNode) => {
    const node = unwrap(expression);
    if (node?.type !== "NewExpression" || !node.callee) {
      return false;
    }
    const { root, keys } = memberPath(source, node.callee);
    let signal = unwrap(node.arguments?.[0]);
    if (
      signal?.type === "ArrowFunctionExpression" &&
      signal.body?.type !== "BlockStatement"
    ) {
      signal = unwrap(signal.body);
    }
    return (
      (keys.at(-1) ?? root?.name) === "LatestRequest" &&
      signal !== undefined &&
      signal !== null &&
      isOwnerSignal(signal)
    );
  };

  /** Whether the target is `this[key]`, which can be any field. */
  const writesOwnKey = (target: AstNode) => {
    const { root, keys } = memberPath(source, target);
    return (
      root?.type === "ThisExpression" && keys.length === 1 && keys[0] === "[]"
    );
  };

  const isRequestField = (member: AstNode) => {
    const owner = enclosingClass(member);
    const name = memberName(member);
    const fields = (owner?.body as { body?: AstNode[] } | undefined)?.body;
    const field = fields?.find(
      (node) => node.type === "PropertyDefinition" && keyOf(node) === name,
    );
    return (
      owner !== undefined &&
      isRequest(field?.value as MaybeNode) &&
      assignedValues(
        owner,
        (target) =>
          target.type === "MemberExpression" &&
          // Any object can be another name for `this`.
          (memberName(target) === name || writesOwnKey(target)),
      ).every(isRequest)
    );
  };

  const isRequestVariable = (identifier: AstNode) => {
    const def = definitionOf(source, identifier);
    if (
      def?.type !== "Variable" ||
      def.node.id?.type !== "Identifier" ||
      !isRequest(def.node.init)
    ) {
      return false;
    }
    let scope: Node = def.node;
    while (scope.parent && !functionTypes.has(scope.type)) {
      scope = scope.parent;
    }
    return assignedValues(
      scope,
      (target) =>
        target.type === "Identifier" &&
        target.name === identifier.name &&
        definitionOf(source, target) === def,
    ).every(isRequest);
  };

  return {
    isStart(callee: MaybeNode) {
      const object = unwrap(callee?.object);
      if (
        callee?.type !== "MemberExpression" ||
        memberName(callee) !== "start" ||
        !object
      ) {
        return false;
      }
      let result = known.get(object);
      if (result === undefined) {
        result =
          object.type === "Identifier"
            ? isRequestVariable(object)
            : object.type === "MemberExpression" &&
              object.object?.type === "ThisExpression" &&
              isRequestField(object);
        known.set(object, result);
      }
      return result;
    },
    isPluginSignal(callee: MaybeNode) {
      const deps = unwrap(callee?.object);
      return (
        callee?.type === "MemberExpression" &&
        memberName(callee) === "getSignal" &&
        deps?.type === "MemberExpression" &&
        memberName(deps) === "deps" &&
        deps.object?.type === "ThisExpression" &&
        (enclosingClass(deps)?.superClass?.name?.endsWith("Plugin") ?? false)
      );
    },
  };
};
