// An operation function runs async work for a UI Logic outside its class, for
// example a method body in a file of its own. It gets the members of the Logic
// from its parameters: `ctx.deps`, `ctx.setState()`, `ctx.getSignal()`. The
// rules have no types, so these names tell what a function receives and what a
// call reaches.
import { literalKeys } from "./architecture-shared.ts";
import type {
  AstNode,
  MemberExpression,
  Node,
  TypeReference,
  VariableDeclarator,
} from "./plugin-types.ts";
import { functionTypes, unwrap, type FunctionNode } from "./react-render.ts";

interface Definition {
  type: string;
  name: AstNode;
  node: AstNode & { id?: AstNode | null; init?: AstNode | null };
}

interface Scope {
  set: Map<string, { defs: Definition[] }>;
  upper: Scope | null;
}

export interface SourceCode {
  text: string;
  getScope(node: AstNode): Scope;
}

interface TypeNode extends TypeReference {
  members?: {
    key?: { name?: string };
    optional?: boolean;
    typeAnnotation?: { typeAnnotation?: TypeNode };
  }[];
  types?: TypeNode[];
}

interface Parameter extends AstNode {
  parameter?: Parameter;
  typeAnnotation?: { typeAnnotation?: TypeNode };
}

/**
 * What an expression is: a context or one of its members, a `dependency` from
 * `deps` (eligible for the uninterruptible command exemption), an `input` from
 * `inputs` or `getInputs()`, or a `callback` that leaves the Logic.
 */
type Kind =
  | "context"
  | "deps"
  | "inputs"
  | "getInputs"
  | "events"
  | "dependency"
  | "input"
  | "callback";

export const signalNames = new Set(["signal", "getSignal"]);
/** The members that only a Logic gives. Other code also takes `deps`. */
const logicMembers = new Set([
  ...signalNames,
  "setState",
  "getState",
  "currentInputs",
  "getInputs",
]);
const contextMembers = new Map<string, Kind>([
  ["deps", "deps"],
  ["inputs", "inputs"],
  ["currentInputs", "inputs"],
  ["getInputs", "getInputs"],
  ["events", "events"],
]);

const memberKind = (kind: Kind | undefined, name: string): Kind | undefined => {
  if (kind === "context") {
    return contextMembers.get(name);
  }
  if (kind === "events") {
    return name === "emit" || name === "emitDetached" ? "callback" : undefined;
  }
  if (kind === "deps" || kind === "dependency") {
    return "dependency";
  }
  if (kind === "inputs" || kind === "input") {
    return "input";
  }
  return undefined;
};

/** `const { onSaved } = ctx.inputs` holds a callback, `const { id } = ctx.deps` mostly data. */
const constantKind = (kind: Kind | undefined, name: string) => {
  const member = memberKind(kind, name);
  if (member !== "dependency" && member !== "input") {
    return member;
  }
  return kind === "inputs" ? "callback" : undefined;
};

export const keyOf = (node: {
  computed?: boolean | undefined;
  key?: { name?: string; value?: unknown } | undefined;
}) =>
  typeof node.key?.value === "string"
    ? node.key.value
    : node.computed
      ? "[]"
      : (node.key?.name ?? "[]");

export const memberName = ({ computed, property }: AstNode) =>
  keyOf({ computed, key: property });

/** The keys from a pattern down to a name: `a`, `b` for `x` in `{ a: { b: x } }`. */
export const patternKeys = ({ name, node: owner }: Definition) => {
  const keys: string[] = [];
  for (let node: Node | undefined = name; node; node = node.parent) {
    if (node === owner) {
      break;
    }
    if (node.type === "Property") {
      keys.unshift(keyOf(node as AstNode));
    }
  }
  return keys;
};

export const definitionOf = (sourceCode: SourceCode, identifier: AstNode) => {
  for (
    let scope: Scope | null = sourceCode.getScope(identifier);
    scope;
    scope = scope.upper
  ) {
    const variable = scope.set.get(identifier.name ?? "");
    if (variable) {
      return variable.defs.length === 1 ? variable.defs[0] : undefined;
    }
  }
  return undefined;
};

/** Resolve local aliases and destructuring without following call results. */
export function memberPath(source: SourceCode, expression: AstNode) {
  const keys: string[] = [];
  const seen = new Set<Node>();
  let root = unwrap(expression);
  let aliased = false;
  while (root && !seen.has(root)) {
    seen.add(root);
    if (root.type === "MemberExpression") {
      keys.unshift(memberName(root));
      root = unwrap(root.object);
    } else if (root.type === "ChainExpression") {
      root = unwrap(root.expression);
    } else if (root.type === "Identifier") {
      const def = definitionOf(source, root);
      if (def?.type !== "Variable" || !def.node.init) {
        break;
      }
      aliased = true;
      keys.unshift(...patternKeys(def));
      root = unwrap(def.node.init);
    } else {
      break;
    }
  }
  return { root, keys, aliased };
}

/** Collects the operation functions of a file while the rule visits it. */
export const operationFunctions = (sourceCode: SourceCode) => {
  const contexts = new Set<Node>();
  const reads: { object: AstNode; names: string[] }[] = [];
  const declaredTypes = new Map<string, TypeNode>();
  const kinds = new Map<Definition, Kind | undefined>();
  const receivedNames = new Map<Node, Set<string>>();

  const variableKind = (definition: Definition): Kind | undefined => {
    const keys = patternKeys(definition);
    if (definition.type === "Parameter") {
      return keys.length
        ? keys.reduce<Kind | undefined>(memberKind, "context")
        : (contextMembers.get(definition.name.name ?? "") ?? "context");
    }
    if (definition.type !== "Variable") {
      return undefined;
    }
    const init = unwrap(definition.node.init);
    const kind =
      init?.type === "MemberExpression"
        ? constantKind(kindOf(init.object), memberName(init))
        : kindOf(init);
    return kind === "dependency" || kind === "input"
      ? undefined
      : keys.reduce(constantKind, kind);
  };

  const kindOf = (node: AstNode | null | undefined): Kind | undefined => {
    const expression = unwrap(node);
    switch (expression?.type) {
      case "ChainExpression":
        return kindOf(expression.expression);
      case "MemberExpression":
        return memberKind(kindOf(expression.object), memberName(expression));
      case "CallExpression":
        return kindOf(expression.callee) === "getInputs" ? "inputs" : undefined;
      case "Identifier": {
        const definition = definitionOf(sourceCode, expression);
        if (!definition) {
          return undefined;
        }
        if (!kinds.has(definition)) {
          // Stops at a variable whose value reads itself.
          kinds.set(definition, undefined);
          kinds.set(definition, variableKind(definition));
        }
        return kinds.get(definition);
      }
      default:
        return undefined;
    }
  };

  const typeMembers = (
    type: TypeNode | undefined,
    seen: string[] = [],
  ): string[] => {
    if (type?.type === "TSTypeLiteral") {
      return (type.members ?? []).map(keyOf);
    }
    if (type?.type === "TSIntersectionType") {
      return (type.types ?? []).flatMap((part) => typeMembers(part, seen));
    }
    const name = type?.typeName?.name;
    if (!name || seen.includes(name)) {
      return [];
    }
    if (name === "Pick") {
      return literalKeys(type.typeArguments?.params[1]).map(String);
    }
    return typeMembers(declaredTypes.get(name), [...seen, name]);
  };

  /** Whether the declared type of a parameter has a `signal: AbortSignal`. */
  const declaresSignal = (
    type: TypeNode | undefined,
    seen: string[] = [],
  ): boolean => {
    const name = type?.typeName?.name;
    if (name) {
      return (
        !seen.includes(name) &&
        declaresSignal(declaredTypes.get(name), [...seen, name])
      );
    }
    return type?.type === "TSIntersectionType"
      ? (type.types ?? []).some((part) => declaresSignal(part, seen))
      : (type?.members ?? []).some(
          (member) =>
            keyOf(member) === "signal" &&
            !member.optional &&
            member.typeAnnotation?.typeAnnotation?.typeName?.name ===
              "AbortSignal",
        );
  };

  const parameterNames = (parameter: Parameter): string[] => {
    const target = (parameter.left ??
      parameter.parameter ??
      parameter) as Parameter;
    if (target !== parameter) {
      return parameterNames(target);
    }
    return [
      ...(target.name ? [target.name] : []),
      ...(target.properties ?? []).map(keyOf),
      ...typeMembers(target.typeAnnotation?.typeAnnotation),
    ];
  };

  const namesOf = (fn: FunctionNode) => {
    let names = receivedNames.get(fn);
    if (!names) {
      names = new Set((fn.params ?? []).flatMap(parameterNames));
      receivedNames.set(fn, names);
    }
    return names;
  };

  /** The parameter behind a name: `ctx` itself, or `b` in `const a = ctx, b = a`. */
  const parameterOf = (
    identifier: AstNode,
    seen: Definition[] = [],
  ): Definition | undefined => {
    const definition = definitionOf(sourceCode, identifier);
    if (!definition || definition.type === "Parameter") {
      return definition;
    }
    const init = unwrap(definition.node.init);
    return definition.node.id?.type === "Identifier" &&
      init?.type === "Identifier" &&
      !seen.includes(definition)
      ? parameterOf(init, [...seen, definition])
      : undefined;
  };

  return {
    readMember(member: MemberExpression) {
      const object = unwrap(member.object);
      const name = memberName(member);
      if (
        object?.type === "Identifier" &&
        (logicMembers.has(name) || contextMembers.has(name))
      ) {
        reads.push({ object, names: [name] });
      }
    },
    readPattern({ id, init }: VariableDeclarator) {
      const object = unwrap(init);
      if (id.type === "ObjectPattern" && object?.type === "Identifier") {
        reads.push({ object, names: (id.properties ?? []).map(keyOf) });
      }
    },
    declareType(name: string | undefined, type: AstNode | undefined) {
      if (name && type) {
        declaredTypes.set(name, type as TypeNode);
      }
    },
    /** Adds what the functions read from their parameters. Call it once, after the visit. */
    resolveReads() {
      for (const { object, names } of reads) {
        const parameter = parameterOf(object);
        if (parameter) {
          if (
            names.some(
              (name) =>
                !signalNames.has(name) &&
                (logicMembers.has(name) || contextMembers.has(name)),
            )
          ) {
            contexts.add(parameter.name);
          }
          const received = namesOf(parameter.node);
          names.forEach((name) => received.add(name));
        }
      }
    },
    holdsSignal: (name: Parameter) =>
      declaresSignal(name.typeAnnotation?.typeAnnotation),
    isContext(name: AstNode) {
      return (
        contexts.has(name) ||
        parameterNames(name).some((key) => signalNames.has(key))
      );
    },
    /** The members of a Logic that the functions around the node receive. */
    received(node: Node) {
      const names = new Set<string>();
      for (let owner = node.parent; owner; owner = owner.parent) {
        if (functionTypes.has(owner.type)) {
          for (const name of namesOf(owner)) {
            if (logicMembers.has(name)) {
              names.add(name);
            }
          }
        }
      }
      return names;
    },
    /** Whether the callee belongs to the dependencies, inputs, or events of the Logic. */
    callKind(
      callee: AstNode,
      followAliases: boolean,
    ): "dependency" | "signal" | undefined {
      let kind = kindOf(callee);
      if (!kind && followAliases) {
        const { root, keys } = memberPath(sourceCode, callee);
        kind = keys.reduce(memberKind, kindOf(root));
      }
      if (kind === "dependency") {
        return "dependency";
      }
      return kind === "input" || kind === "callback" ? "signal" : undefined;
    },
  };
};
