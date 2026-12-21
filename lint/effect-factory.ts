// Finds Promise factories that new or changed async work must not add: an
// inline async function given to `executeTask` or to a save of
// `KeyedSavesPlugin`, and the `run` option of a `CachedLoad`. Old code has
// many of them, so `.oxlintrc.json` does not turn the rule on. The check
// `scripts/check-effect.ts` runs it on the changed files of a branch, on both
// sides of the change, and reports only the operations whose syntax changed.
// Each message ends with that syntax hash, which the check reads and removes.
// The check chooses the files, also folders outside `src/` that a project
// lists, so the rule reads each file that it gets, except test files.
import { createHash } from "node:crypto";
import { TEST_FILE } from "./paths.ts";
import type {
  AstNode,
  CallExpression,
  Property,
  Rule,
} from "./plugin-types.ts";
import { unwrap } from "./react-render.ts";

// Keys that hold no behavior: positions, the quote style of a literal, and
// the types, which TypeScript removes.
const IGNORED_KEYS = new Set([
  "parent",
  "start",
  "end",
  "range",
  "loc",
  "raw",
  "directive",
  "typeAnnotation",
  "typeArguments",
  "typeParameters",
  "returnType",
]);

// A type declaration inside a callback has no runtime behavior.
const TYPE_DECLARATIONS = new Set([
  "TSTypeAliasDeclaration",
  "TSInterfaceDeclaration",
  "TSDeclareFunction",
]);

const TYPE_WRAPPERS = new Set([
  "ParenthesizedExpression",
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "TSTypeAssertion",
  "TSInstantiationExpression",
]);

function shape(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value
      .filter(
        (item: { type?: unknown } | null) =>
          !TYPE_DECLARATIONS.has(String(item?.type)),
      )
      .map(shape);
  }
  if (typeof value === "bigint") {
    return `${value}n`;
  }
  if (!value || typeof value !== "object") {
    return value;
  }
  const node = value as Record<string, unknown>;
  if (typeof node.type === "string" && TYPE_WRAPPERS.has(node.type)) {
    return shape(node.expression);
  }
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(node).toSorted()) {
    if (!IGNORED_KEYS.has(key)) {
      result[key] = shape(node[key]);
    }
  }
  return result;
}

/** The same for two versions that differ only in comments, layout or types. */
function syntaxHash(node: AstNode): string {
  return createHash("sha256")
    .update(JSON.stringify(shape(node)))
    .digest("hex")
    .slice(0, 16);
}

const isAsyncFunction = (node: AstNode | undefined): boolean => {
  const value = unwrap(node) as (AstNode & { async?: boolean }) | null;
  return (
    (value?.type === "ArrowFunctionExpression" ||
      value?.type === "FunctionExpression") &&
    value.async === true
  );
};

const propertyName = (node: AstNode | undefined): string | null =>
  node?.type === "MemberExpression" && !node.computed
    ? (node.property?.name ?? null)
    : null;

const isThisMember = (node: AstNode | undefined, name: string): boolean =>
  node?.type === "MemberExpression" &&
  node.object?.type === "ThisExpression" &&
  propertyName(node) === name;

const isNewKeyedSaves = (node: AstNode | null | undefined): boolean => {
  const value = unwrap(node);
  return (
    value?.type === "NewExpression" &&
    value.callee?.type === "Identifier" &&
    value.callee.name === "KeyedSavesPlugin"
  );
};

/** `saves: () => new KeyedSavesPlugin()`, also with a block body. */
function createsKeyedSaves(node: AstNode | undefined): boolean {
  const factory = unwrap(node);
  if (
    factory?.type !== "ArrowFunctionExpression" &&
    factory?.type !== "FunctionExpression"
  ) {
    return false;
  }
  const body = factory.body as (AstNode & { body?: AstNode[] }) | undefined;
  if (body?.type !== "BlockStatement") {
    return isNewKeyedSaves(body);
  }
  return (body.body ?? []).some(
    (statement) =>
      statement.type === "ReturnStatement" &&
      isNewKeyedSaves(statement.argument),
  );
}

const SUGGESTION =
  "Give it a lazy Effect factory, such as `() => this.saveEffect()` or `() => Effect.gen({ self: this }, function* () { … })`. See docs/agents/code-architecture.md#effect-for-async-work.";

export const effectFactory: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "New and changed async operations give a lazy Effect factory to executeTask, KeyedSavesPlugin and CachedLoad.",
    },
    schema: [],
    messages: {
      task: `\`{{call}}\` gets an inline async function. ${SUGGESTION} [effect:{{hash}}]`,
      cache:
        'This `CachedLoad` has the Promise runner `run`. Use `runEffect: (work) => this.executeTask("<name>", work)`, and return an Effect from `fetch`. See docs/agents/code-architecture.md#effect-for-async-work. [effect:{{hash}}]',
    },
  },
  create(context) {
    const filename = (context.filename ?? context.getFilename()).split(/[\\/]/);
    if (TEST_FILE.test(filename.at(-1) ?? "")) {
      return {};
    }
    // The plugin names of `KeyedSavesPlugin` instances in this file. A name
    // that comes in another way, such as a destructured binding, is for review.
    const savesNames = new Set<string>();
    const calls: CallExpression[] = [];

    return {
      Property(node: Property) {
        if (!node.computed && node.key.name && createsKeyedSaves(node.value)) {
          savesNames.add(node.key.name);
        }
      },
      NewExpression(node: AstNode) {
        const options = unwrap(node.arguments?.[0]);
        if (
          node.callee?.type === "Identifier" &&
          node.callee.name === "CachedLoad" &&
          options?.type === "ObjectExpression" &&
          (options.properties ?? []).some(
            (property) =>
              property.type === "Property" &&
              !property.computed &&
              (property.key?.name ?? property.key?.value) === "run",
          )
        ) {
          context.report({
            node,
            messageId: "cache",
            data: { hash: syntaxHash(node) },
          });
        }
      },
      CallExpression(node: CallExpression) {
        calls.push(node);
      },
      "Program:exit"() {
        for (const call of calls) {
          const callee = call.callee;
          const method = propertyName(callee);
          let factory: AstNode | undefined;
          let name = "";
          if (isThisMember(callee, "executeTask")) {
            factory = call.arguments[1];
            name = "this.executeTask";
          } else if (method === "save" || method === "savePage") {
            const plugin = callee.object;
            const pluginName = propertyName(plugin);
            if (
              pluginName &&
              savesNames.has(pluginName) &&
              isThisMember(plugin?.object, "plugins")
            ) {
              factory = call.arguments[method === "save" ? 1 : 0];
              name = `this.plugins.${pluginName}.${method}`;
            }
          }
          if (factory && isAsyncFunction(factory)) {
            context.report({
              node: call,
              messageId: "task",
              data: { call: name, hash: syntaxHash(call as AstNode) },
            });
          }
        }
      },
    };
  },
};
