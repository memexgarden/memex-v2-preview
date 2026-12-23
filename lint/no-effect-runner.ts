import path from "node:path";
import { definitionOf, type SourceCode } from "./logic-operations.ts";
import {
  describeFile,
  isListed,
  TEST_FILE,
  type FileDescription,
} from "./paths.ts";
import type {
  AstNode,
  CallExpression,
  ExportNamedDeclaration,
  ImportDeclaration,
  JsxAttribute,
  NewExpression,
  Node,
  Rule,
  RuleContext,
  VariableDeclarator,
} from "./plugin-types.ts";
import { enclosingFunction, unwrap } from "./react-render.ts";

const RUNNER_NAMES = new Set([
  "runPromise",
  "runPromiseWith",
  "runPromiseExit",
  "runPromiseExitWith",
  "runSync",
  "runSyncWith",
  "runSyncExit",
  "runSyncExitWith",
  "runFork",
  "runForkWith",
  "runCallback",
  "runCallbackWith",
]);

const SPEC_FILE = /\.spec\.[cm]?[jt]sx?$/;
const JSX_FILE = /\.[jt]sx$/;
const HANDLER_EFFECT_HELPER = "features/core/handlers/handler-effect.ts";
const HTTP_APP_FILE = "features/core/server/http-app.ts";

function restrictedMessageId(
  file: FileDescription | null,
): "runner" | "handlerRunner" | null {
  if (!file || file.isTestFile || SPEC_FILE.test(file.file)) {
    return null;
  }
  if (file.workspace.endsWith("/server")) {
    if (isListed(file, [HANDLER_EFFECT_HELPER])) {
      return null;
    }
    if (file.role === "handlers" || isListed(file, [HTTP_APP_FILE])) {
      return "handlerRunner";
    }
    if (file.role === "logic") {
      return "runner";
    }
  }
  if (file.role === "services" || file.role === "storage") {
    return "runner";
  }
  if (
    file.workspace.endsWith("/client") &&
    file.role === "ui" &&
    JSX_FILE.test(file.file)
  ) {
    return "runner";
  }
  return null;
}

const PACKAGE = Symbol("effect");
const EFFECT = Symbol("effect/Effect");
type Value = typeof PACKAGE | typeof EFFECT | { runner: string } | string;

function moduleValue(
  source: unknown,
): typeof PACKAGE | typeof EFFECT | undefined {
  if (source === "effect") {
    return PACKAGE;
  }
  if (source === "effect/Effect") {
    return EFFECT;
  }
  return undefined;
}

function member(
  object: Value | undefined,
  key: string | undefined,
): Value | undefined {
  if (object === PACKAGE && key === "Effect") {
    return EFFECT;
  }
  if (object === EFFECT && key && RUNNER_NAMES.has(key)) {
    return { runner: key };
  }
  if (
    typeof object === "object" &&
    (key === "call" || key === "apply" || key === "bind")
  ) {
    return object;
  }
  return undefined;
}

type Expression = AstNode & { operator?: string; source?: AstNode };
type Write = { target: AstNode; value: AstNode; keys: (AstNode | string)[] };
const isSimpleAssignment = (node?: Expression) => node?.operator === "=";

// Only parts of names that the rule reads can contribute to a computed key.
const lookupNames = [
  ...RUNNER_NAMES,
  "Effect",
  "effect/Effect",
  "call",
  "apply",
  "bind",
];
function concatenate(left: string[], right: string[]) {
  return left
    .flatMap((prefix) => right.map((suffix) => prefix + suffix))
    .filter((part) => lookupNames.some((name) => name.includes(part)));
}

const isNode = (node: object | undefined): node is AstNode =>
  !!node && "type" in node && typeof node.type === "string";

interface RunnerOptions {
  /** Check every file that Oxlint selects, except test and spec files. */
  strict?: boolean;
  /** Exact paths from the lint working directory, with extensions and forward slashes. */
  boundaryFiles?: string[];
}

type RunnerContext = RuleContext<RunnerOptions> & {
  sourceCode: SourceCode;
  physicalFilename?: string;
  cwd?: string;
};

function restriction(context: RunnerContext) {
  const filename = context.filename ?? context.getFilename();
  const existing = restrictedMessageId(describeFile(filename));
  const options = context.options[0];
  if (existing || !options?.strict) {
    return existing;
  }
  // A project adapter can map several workspaces to one template filename.
  // Only the file on disk can identify an approved boundary.
  const physical = context.physicalFilename ?? filename;
  const relative = path
    .relative(context.cwd ?? process.cwd(), physical)
    .split(path.sep)
    .join("/");
  if (
    TEST_FILE.test(relative) ||
    SPEC_FILE.test(relative) ||
    options.boundaryFiles?.includes(relative)
  ) {
    return null;
  }
  return "boundary";
}

export const noEffectRunner: Rule<RunnerOptions> = {
  meta: {
    type: "problem",
    docs: {
      description: "Restrict Effect runners to task and process boundaries.",
    },
    schema: [
      {
        type: "object",
        properties: {
          strict: { type: "boolean" },
          boundaryFiles: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      boundary:
        "Only approved task and process boundaries can run or forward `{{runner}}`. Return an Effect to the caller or use the task or handler runner. See docs/agents/effect.md.",
      runner:
        "Do not run an Effect with `{{runner}}` in backend Logic, a Service, Storage, or a React component. Return an Effect from backend Logic, Service, and Storage methods, and call Logic actions from components. Run Effects at a boundary such as `executeTask`, `runHandlerEffect`, or a CLI script. See docs/agents/code-architecture.md.",
      handlerRunner:
        "Do not run an Effect directly with `{{runner}}` in an HTTP handler. Use `runHandlerEffect` from `features/core/handlers/handler-effect.ts` so client disconnects map to status 499 instead of server errors. See docs/agents/code-architecture.md.",
    },
  },
  create(context: RunnerContext) {
    const messageId = restriction(context);
    if (!messageId) {
      return {};
    }

    const imports = new Map<Node, Value>();
    const writes = new Map<Node, Write[]>();
    const uses: AstNode[] = [];
    const cache = new Map<Node, Value[]>();
    const definition = (id: AstNode) => definitionOf(context.sourceCode, id);

    function record({ target, value, keys }: Write) {
      if (target.type === "AssignmentPattern" && target.left) {
        record({ target: target.left, value, keys });
      } else if (target.type === "ObjectPattern") {
        for (const {
          key,
          computed,
          value: local,
          argument,
        } of target.properties ?? []) {
          if (argument) {
            record({ target: argument, value, keys });
          } else if (local && isNode(key)) {
            const property = !computed && key.name ? key.name : key;
            record({ target: local, value, keys: [...keys, property] });
          }
        }
      } else if (target.type === "Identifier") {
        const binding = definition(target);
        if (!binding) {
          return;
        }
        if (binding.node.parent?.parent?.type === "ExportNamedDeclaration") {
          uses.push(target);
        }
        const entries = writes.get(binding) ?? [];
        entries.push({ target, value, keys });
        writes.set(binding, entries);
      } else if (target.type === "MemberExpression") {
        uses.push(value);
      }
    }

    function names(key?: AstNode | string): string[] {
      if (typeof key === "string") {
        return [key];
      }
      return resolve(key).filter((value) => typeof value === "string");
    }

    function members(objects: Value[], key?: AstNode | string): Value[] {
      if (!objects.length) {
        return [];
      }
      const result: Value[] = [];
      for (const name of names(key)) {
        for (const object of objects) {
          const value = member(object, name);
          if (value !== undefined) {
            result.push(value);
          }
        }
      }
      return result;
    }

    function bindingValues(id: AstNode): Value[] {
      const binding = definition(id);
      if (!binding) {
        return [];
      }
      const imported = imports.get(binding.node);
      if (imported) {
        return [imported];
      }
      const entries = writes.get(binding);
      if (!entries) {
        return [];
      }
      // A closure can run after a later assignment. Only an unconditional
      // write in the same block replaces all earlier values.
      const owner = enclosingFunction(id);
      const results: Value[] = [];
      for (let i = entries.length - 1; i >= 0; i--) {
        const entry = entries[i];
        if (!entry) {
          continue;
        }
        const { target, value, keys } = entry;
        const sameFunction = owner === enclosingFunction(target);
        // The right side reads the previous value. An exported target itself
        // represents the value that the assignment publishes.
        const later =
          target !== id &&
          value.range &&
          id.range &&
          value.range[1] > id.range[0];
        if (sameFunction && later) {
          continue;
        }
        let values = resolve(value);
        for (const key of keys) {
          values = members(values, key);
        }
        results.push(...values);
        const statement = target.parent?.parent;
        if (
          (sameFunction ||
            (!later && owner?.type === "ArrowFunctionExpression")) &&
          statement?.type === "ExpressionStatement" &&
          statement.parent === binding.node.parent?.parent &&
          isSimpleAssignment(target.parent)
        ) {
          break;
        }
      }
      return results;
    }

    function resolve(input?: AstNode | null): Value[] {
      const node = unwrap(input);
      if (!node) {
        return [];
      }
      const cached = cache.get(node);
      if (cached) {
        return cached;
      }
      // Break cycles between aliases before following their initializers.
      cache.set(node, []);
      const values = [...new Set(read(node))];
      cache.set(node, values);
      return values;
    }

    function read(node: Expression): Value[] {
      switch (node.type) {
        case "ChainExpression":
        case "AwaitExpression":
        case "TSInstantiationExpression":
          return resolve(node.expression ?? node.argument);
        case "SequenceExpression":
          return resolve(node.expressions?.at(-1));
        case "ConditionalExpression":
          return [...resolve(node.consequent), ...resolve(node.alternate)];
        case "LogicalExpression":
          return [...resolve(node.left), ...resolve(node.right)];
        case "AssignmentExpression":
          return resolve(node.right);
        case "Identifier":
          return bindingValues(node);
        case "Literal":
          return typeof node.value === "string" ? [node.value] : [];
        case "BinaryExpression":
          return node.operator === "+"
            ? concatenate(names(node.left), names(node.right))
            : [];
        case "TemplateLiteral": {
          let result = [""];
          for (const [i, part] of (node.quasis ?? []).entries()) {
            if (i) {
              result = concatenate(result, names(node.expressions?.[i - 1]));
            }
            result = concatenate(result, [part.value.raw]);
          }
          return result;
        }
        case "MemberExpression":
          return members(
            resolve(node.object),
            node.computed ? node.property : node.property?.name,
          );
        case "ImportExpression":
          return names(node.source)
            .map(moduleValue)
            .filter((value) => value !== undefined);
        case "CallExpression":
          if (
            node.callee?.type === "Identifier" &&
            node.callee.name === "require" &&
            !definition(node.callee)
          ) {
            return names(node.arguments?.[0])
              .map(moduleValue)
              .filter((value) => value !== undefined);
          }
      }
      return [];
    }

    const visitors = {
      ImportDeclaration(node: ImportDeclaration) {
        const source = moduleValue(node.source.value);
        if (!source || node.importKind === "type") {
          return;
        }
        for (const specifier of node.specifiers) {
          if (specifier.importKind === "type") {
            continue;
          }
          const key = specifier.imported?.name ?? specifier.imported?.value;
          const value =
            specifier.type === "ImportNamespaceSpecifier"
              ? source
              : member(source, key);
          if (value !== undefined) {
            imports.set(specifier, value);
          }
        }
      },
      VariableDeclarator({ id, init }: VariableDeclarator) {
        if (!init) {
          return;
        }
        record({ target: id, value: init, keys: [] });
      },
      AssignmentExpression({ left, right }: AstNode) {
        if (left && right) {
          record({ target: left, value: right, keys: [] });
        }
      },
      CallExpression(node: CallExpression) {
        uses.push(node.callee, ...node.arguments);
      },
      JSXAttribute({ value }: JsxAttribute) {
        if (value?.type === "JSXExpressionContainer" && value.expression) {
          uses.push(value.expression);
        }
      },
      NewExpression(node: NewExpression & { arguments: AstNode[] }) {
        uses.push(...node.arguments);
      },
      ReturnStatement({ argument }: AstNode) {
        if (argument) {
          uses.push(argument);
        }
      },
      ArrowFunctionExpression({ body }: AstNode) {
        if (body && body.type !== "BlockStatement") {
          uses.push(body);
        }
      },
      Property({ parent, value }: { parent?: Node; value?: AstNode }) {
        if (parent?.type === "ObjectExpression" && value) {
          uses.push(value);
        }
      },
      PropertyDefinition({ value }: { value?: AstNode }) {
        if (value) {
          uses.push(value);
        }
      },
      AssignmentPattern({ right }: AstNode) {
        if (right) {
          uses.push(right);
        }
      },
      ArrayExpression({ elements }: AstNode) {
        for (const element of elements ?? []) {
          if (element) {
            uses.push(element);
          }
        }
      },
      ExportDefaultDeclaration({ declaration }: { declaration: AstNode }) {
        uses.push(declaration);
      },
      ExportNamedDeclaration(node: ExportNamedDeclaration) {
        if (node.exportKind === "type") {
          return;
        }
        for (const { local, exportKind } of node.specifiers) {
          if (exportKind === "type" || !isNode(local)) {
            continue;
          }
          if (!node.source) {
            uses.push(local);
          } else {
            const value = member(moduleValue(node.source.value), local.name);
            if (typeof value === "object") {
              context.report({ node: local, messageId, data: value });
            }
          }
        }
      },
      "Program:exit"() {
        for (const node of uses) {
          const value = resolve(node).find(
            (candidate) => typeof candidate === "object",
          );
          if (value) {
            context.report({ node, messageId, data: value });
          }
        }
      },
    };
    return visitors;
  },
};
