import {
  definitionOf,
  keyOf,
  memberName,
  memberPath,
  patternKeys,
  type SourceCode,
} from "./logic-operations.ts";
import type { signalFlow } from "./logic-signal-flow.ts";
import { signalRequests } from "./logic-signal-requests.ts";
import type { AstNode, Node, TypeReference } from "./plugin-types.ts";
import { unwrap } from "./react-render.ts";

type Value = "owner" | "getSignal" | "signal" | "options" | undefined;

function isCallbackProperty(fn: Node) {
  const property = fn.parent;
  const owner = property?.parent?.parent;
  return (
    property?.type === "Property" &&
    (owner?.type === "CallExpression" || owner?.type === "NewExpression")
  );
}

export function signalValues({
  source,
  flow,
  strict,
  holdsSignal,
  isContext,
}: {
  source: SourceCode;
  flow: ReturnType<typeof signalFlow>;
  strict: boolean;
  /** Whether the declared type of a parameter has a `signal: AbortSignal`. */
  holdsSignal: (name: AstNode) => boolean;
  isContext: ((name: AstNode) => boolean) | undefined;
}) {
  const known = new Map<Node, Value>();
  const captured = (node: Node) =>
    !strict || !flow.unguarded(node, () => false);

  const requests = signalRequests(source, (node) => {
    const kind = value(node);
    return kind === "signal" || kind === "getSignal";
  });

  function member(owner: Value, name: string, node: Node): Value {
    if (owner !== "owner") {
      return undefined;
    }
    if (name === "getSignal" && isContext) {
      return "getSignal";
    }
    if (name === "signal" && captured(node)) {
      return "signal";
    }
    return undefined;
  }

  function isCachedLoadFetch(fn: Node) {
    const property = fn.parent as AstNode | undefined;
    const options = property?.parent;
    const owner = options?.parent as AstNode | undefined;
    if (
      property?.type !== "Property" ||
      keyOf(property) !== "fetch" ||
      options?.type !== "ObjectExpression" ||
      owner?.type !== "NewExpression" ||
      !owner.callee
    ) {
      return false;
    }
    const { root, keys } = memberPath(source, owner.callee);
    return (keys.at(-1) ?? root?.name) === "CachedLoad";
  }

  function parameter(fn: Node, name: AstNode, keys: string[]): Value {
    const method = flow.factoryMethod(fn);
    if (method === "promise" || method === "tryPromise") {
      return "signal";
    }
    const typed: AstNode & {
      typeAnnotation?: { typeAnnotation?: TypeReference };
    } = name;
    const type = typed.typeAnnotation?.typeAnnotation;
    if (isCachedLoadFetch(fn)) {
      const param = (fn as { params?: AstNode[] }).params?.[1];
      return !keys.length &&
        (param === name || param?.left === name) &&
        (!type || type.typeName?.name === "AbortSignal")
        ? "signal"
        : undefined;
    }
    if (
      flow.continuations.has(fn) ||
      fn.parent?.type === "CallExpression" ||
      isCallbackProperty(fn)
    ) {
      return undefined;
    }
    if (keys.length === 1) {
      return member("owner", keys[0]!, fn);
    }
    if (keys.length) {
      return undefined;
    }
    if (
      name.name === "signal" &&
      ((!type && isContext) || type?.typeName?.name === "AbortSignal")
    ) {
      return "signal";
    }
    if (isContext && name.name === "getSignal") {
      return "getSignal";
    }
    if (isContext?.(name) || holdsSignal(name)) {
      return "owner";
    }
    return undefined;
  }

  function identifier(node: AstNode): Value {
    const def = definitionOf(source, node);
    if (!def) {
      return undefined;
    }
    const keys = patternKeys(def);
    if (def.type === "Parameter") {
      return parameter(def.node, def.name, keys);
    }
    const declaration: (Node & { kind?: string }) | undefined = def.node.parent;
    if (def.type !== "Variable" || declaration?.kind !== "const") {
      return undefined;
    }
    return keys.reduce<Value>(
      (owner, name) => member(owner, name, def.node),
      value(def.node.init),
    );
  }

  function result(node: AstNode): Value {
    const callee = unwrap(node.callee);
    if (
      (value(callee) === "getSignal" ||
        requests.isPluginSignal(callee) ||
        requests.isStart(callee)) &&
      captured(node)
    ) {
      return "signal";
    }
    if (
      (callee?.type === "Identifier" && callee.name === "combineSignals") ||
      (callee?.type === "MemberExpression" &&
        callee.object?.name === "AbortSignal" &&
        memberName(callee) === "any")
    ) {
      const signals = (node.arguments ?? []).flatMap(
        (arg) => arg.elements ?? [arg],
      );
      if (signals.some(isSignal)) {
        return "signal";
      }
    }
    return undefined;
  }

  function isHarmlessSpread(
    expression?: AstNode | null,
    seen = new Set<Node>(),
  ): boolean {
    const node = unwrap(expression);
    if (!node || seen.has(node)) {
      return false;
    }
    seen.add(node);
    if (node.type === "Identifier") {
      const def = definitionOf(source, node);
      const declaration: (Node & { kind?: string }) | undefined =
        def?.node.parent;
      return (
        def?.type === "Variable" &&
        declaration?.kind === "const" &&
        !patternKeys(def).length &&
        isHarmlessSpread(def.node.init, seen)
      );
    }
    if (node.type !== "ObjectExpression") {
      return false;
    }
    return (node.properties ?? []).every((property) => {
      if (property.type === "SpreadElement") {
        return isHarmlessSpread(property.argument, seen);
      }
      const key = keyOf(property);
      return (
        key !== "signal" && key !== "abort" && key !== "init" && key !== "[]"
      );
    });
  }

  function resolve(node: AstNode): Value {
    switch (node.type) {
      case "ThisExpression":
        return isContext ? undefined : "owner";
      case "ChainExpression":
        return value(node.expression);
      case "Identifier":
        return identifier(node);
      case "MemberExpression":
        return member(value(node.object), memberName(node), node);
      case "CallExpression":
        return result(node);
      case "ObjectExpression":
        // A later assignment or spread can replace an earlier signal.
        for (const property of (node.properties ?? []).toReversed()) {
          if (property.type === "SpreadElement") {
            if (value(property.argument) === "options") {
              return "options";
            }
            if (isHarmlessSpread(property.argument)) {
              continue;
            }
            return undefined;
          }
          const key = keyOf(property);
          if (key === "signal" || key === "abort") {
            return isSignal(property.value) ? "options" : undefined;
          }
          if (key === "init") {
            return value(property.value) === "options" ? "options" : undefined;
          }
        }
    }
    return undefined;
  }

  function value(expression?: AstNode | null): Value {
    const node = unwrap(expression);
    if (!node) {
      return undefined;
    }
    if (!known.has(node)) {
      known.set(node, undefined);
      known.set(node, resolve(node));
    }
    return known.get(node);
  }

  function isSignal(node?: AstNode) {
    return value(node) === "signal";
  }

  function passesSignal(node: AstNode) {
    const argument = value(node);
    return argument === "signal" || argument === "options";
  }

  return { isSignal, passesSignal };
}
