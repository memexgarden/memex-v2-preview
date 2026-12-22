// `useLogic` compares `deps` by value: plain objects and arrays by their
// entries, each other value by identity. A function, a class instance, or a
// JSX element that the component makes during render is a new value on each
// render, so the hook makes a new Logic on each render. The development
// warning of the hook finds this when the page runs. This rule finds it when
// the code is written.
import { describeFile } from "./paths.ts";
import type { AstNode, CallExpression, Rule } from "./plugin-types.ts";
import { unwrap } from "./react-render.ts";

const newOnEachRender = new Set([
  "ArrowFunctionExpression",
  "FunctionExpression",
  "NewExpression",
  "CallExpression",
  "ClassExpression",
  "JSXElement",
  "JSXFragment",
]);
// These calls give a string, a number, or a boolean, which compare by value.
const primitiveCalls = new Set(["String", "Number", "Boolean"]);

const isNewValue = (node: AstNode) =>
  (newOnEachRender.has(node.type) &&
    !(
      node.type === "CallExpression" &&
      node.callee?.type === "Identifier" &&
      primitiveCalls.has(node.callee.name ?? "")
    )) ||
  (node.type === "Literal" && "regex" in node && Boolean(node.regex));

interface Scope {
  set: Map<string, { defs: Definition[]; scope: { variableScope: object } }>;
  upper: Scope | null;
  variableScope: object;
}

interface Definition {
  type: string;
  node: { init?: AstNode | null };
  parent?: { kind?: string };
}

interface ScopeContext {
  sourceCode: { getScope(node: AstNode): Scope };
}

export const logicDeps: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Each value in the deps of useLogic is the same on each render, or plain data.",
    },
    schema: [],
    messages: {
      unstable:
        "This deps value is new on each render, so useLogic makes a new Logic on each render. Pass it in `inputs`, or in `initialInputs` when the Logic needs only the first value. See docs/agents/ui-logic.md.",
    },
  },
  create(context) {
    const file = describeFile(context.filename ?? context.getFilename());
    if (!file || file.isTestFile || !file.workspace.endsWith("/client")) {
      return {};
    }
    const { sourceCode } = context as unknown as ScopeContext;

    const check = (value: AstNode | null | undefined) => {
      const node = unwrap(value);
      if (!node) {
        return;
      }
      if (node.type === "ObjectExpression") {
        for (const property of node.properties ?? []) {
          if (property.type === "Property") {
            check(property.value);
          }
        }
      } else if (node.type === "ArrayExpression") {
        for (const element of node.elements ?? []) {
          if (element && element.type !== "SpreadElement") {
            check(element);
          }
        }
      } else if (isNewValue(node)) {
        context.report({ node, messageId: "unstable" });
      }
    };

    // `const deps = { … }; useLogic({ LogicClass, deps })`: a const of the
    // same function that holds an object literal.
    const localObject = (identifier: AstNode) => {
      const callerScope = sourceCode.getScope(identifier).variableScope;
      for (
        let scope: Scope | null = sourceCode.getScope(identifier);
        scope;
        scope = scope.upper
      ) {
        const variable = scope.set.get(identifier.name ?? "");
        if (!variable) {
          continue;
        }
        const [definition] = variable.defs;
        const init = unwrap(definition?.node.init);
        return variable.defs.length === 1 &&
          definition?.type === "Variable" &&
          definition.parent?.kind === "const" &&
          variable.scope.variableScope === callerScope &&
          init?.type === "ObjectExpression"
          ? init
          : undefined;
      }
      return undefined;
    };

    return {
      CallExpression(node: CallExpression) {
        const options = unwrap(node.arguments[0]);
        if (
          node.callee.type !== "Identifier" ||
          node.callee.name !== "useLogic" ||
          options?.type !== "ObjectExpression"
        ) {
          return;
        }
        const deps = unwrap(
          options.properties?.find(
            (property) =>
              property.type === "Property" && property.key?.name === "deps",
          )?.value,
        );
        if (deps?.type === "ObjectExpression") {
          check(deps);
        } else if (deps?.type === "Identifier") {
          check(localObject(deps));
        }
      },
    };
  },
};
