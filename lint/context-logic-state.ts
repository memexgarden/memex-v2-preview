// A context value that holds the state of a Logic is a new object on each
// state change, so each component that reads the context renders again,
// whatever field it reads. The provider gives the Logic, which stays the
// same object, and each consumer subscribes to the fields that it reads.
import { describeFile } from "./paths.ts";
import type {
  AstNode,
  JsxOpeningElement,
  Rule,
  VariableDeclarator,
} from "./plugin-types.ts";
import { unwrap, walk } from "./react-render.ts";

const ownerHook = "useLogic";
const stateHooks = new Set(["useLogicState"]);

interface Variable {
  name: string;
}

interface Scope {
  set: Map<string, Variable>;
  upper: Scope | null;
}

interface ScopeContext {
  sourceCode: { getScope(node: AstNode): Scope };
}

const calleeName = (node: AstNode | null | undefined) => {
  const call = unwrap(node);
  if (call?.type !== "CallExpression") {
    return undefined;
  }
  const callee = call.callee;
  return callee?.type === "MemberExpression"
    ? callee.property?.name
    : callee?.name;
};

/** The names that a declaration makes, also from a destructuring pattern. */
const declaredNames = (pattern: AstNode): AstNode[] => {
  const names: AstNode[] = [];
  walk(pattern, (node) => {
    if (node.type === "Identifier") {
      names.push(node);
    }
    // A default value is an expression, not a name.
    if (node.type === "AssignmentPattern") {
      walk(node.left!, (left) => {
        if (left.type === "Identifier") {
          names.push(left);
        }
      });
      return false;
    }
    if (node.type === "Property" && node.value) {
      walk(node.value as AstNode, (value) => {
        if (value.type === "Identifier") {
          names.push(value);
        }
      });
      return false;
    }
  });
  return names;
};

/** An identifier that reads a variable, not a property name or an object key. */
const isReference = (node: AstNode) => {
  const parent = node.parent as AstNode | undefined;
  if (
    parent?.type === "MemberExpression" &&
    parent.property === node &&
    !parent.computed
  ) {
    return false;
  }
  return !(
    parent?.type === "Property" &&
    (parent as AstNode & { key?: AstNode; shorthand?: boolean }).key === node &&
    !parent.computed &&
    !(parent as AstNode & { shorthand?: boolean }).shorthand
  );
};

export const contextLogicState: Rule = {
  meta: {
    type: "problem",
    docs: {
      description: "A React context gives a Logic, never the state of a Logic.",
    },
    schema: [],
    messages: {
      state:
        "This context value holds the state of a Logic. The value is a new object on each state change, so each component that reads the context renders again. Give the Logic in the context, and let each consumer subscribe to the fields it reads with `useLogicState(logic)`. See docs/agents/ui-logic.md.",
    },
  },
  create(context) {
    const file = describeFile(context.filename ?? context.getFilename());
    if (!file || file.isTestFile || !file.workspace.endsWith("/client")) {
      return {};
    }
    const { sourceCode } = context as unknown as ScopeContext;
    const find = (identifier: AstNode) => {
      for (
        let scope: Scope | null = sourceCode.getScope(identifier);
        scope;
        scope = scope.upper
      ) {
        const variable = scope.set.get(identifier.name ?? "");
        if (variable) {
          return variable;
        }
      }
      return undefined;
    };
    // `const auth = useLogic(...)`: `auth.logic` is fine, the rest is state.
    const results = new Set<Variable>();
    const states = new Set<Variable>();
    const contexts = new Set<Variable>();
    const providers: { node: AstNode; value: AstNode }[] = [];

    const readsState = (expression: AstNode) => {
      let found = false;
      walk(expression, (node) => {
        if (found) {
          return false;
        }
        const name = calleeName(node);
        if (name === ownerHook || stateHooks.has(name ?? "")) {
          found = true;
          return false;
        }
        if (node.type !== "Identifier" || !isReference(node)) {
          return;
        }
        const variable = find(node);
        if (!variable) {
          return;
        }
        const parent = node.parent as AstNode | undefined;
        const readsLogic =
          parent?.type === "MemberExpression" &&
          parent.object === node &&
          !parent.computed &&
          parent.property?.name === "logic";
        if (states.has(variable) || (results.has(variable) && !readsLogic)) {
          found = true;
        }
      });
      return found;
    };

    return {
      VariableDeclarator(node: VariableDeclarator) {
        const init = unwrap(node.init);
        if (!init) {
          return;
        }
        const name = calleeName(init);
        if (name === "createContext" && node.id.type === "Identifier") {
          const variable = find(node.id);
          if (variable) {
            contexts.add(variable);
          }
          return;
        }
        const names = declaredNames(node.id);
        if (name === ownerHook && node.id.type === "Identifier") {
          const variable = find(node.id);
          if (variable) {
            results.add(variable);
          }
          return;
        }
        if (name === ownerHook && node.id.type === "ObjectPattern") {
          // Only the `logic` of the result is not state.
          for (const property of node.id.properties ?? []) {
            const key = (property as AstNode & { key?: AstNode }).key;
            if (property.type === "Property" && key?.name === "logic") {
              continue;
            }
            for (const identifier of declaredNames(property as AstNode)) {
              const variable = find(identifier);
              if (variable) {
                states.add(variable);
              }
            }
          }
          return;
        }
        // A value from a state hook, or a value made from state.
        if (stateHooks.has(name ?? "") || readsState(init)) {
          for (const identifier of names) {
            const variable = find(identifier);
            if (variable) {
              states.add(variable);
            }
          }
        }
      },
      JSXOpeningElement(node: JsxOpeningElement) {
        const name = node.name;
        const isProvider =
          (name.type === "JSXMemberExpression" &&
            name.property?.name === "Provider") ||
          (name.type === "JSXIdentifier" &&
            ((name.name ?? "").endsWith("Context") ||
              [...contexts].some((variable) => variable.name === name.name)));
        const value = node.attributes?.find(
          (attribute) =>
            attribute.type === "JSXAttribute" &&
            attribute.name.name === "value" &&
            attribute.value?.type === "JSXExpressionContainer",
        )?.value?.expression;
        if (isProvider && value) {
          providers.push({ node: value, value });
        }
      },
      "Program:exit"() {
        for (const { node, value } of providers) {
          if (readsState(value)) {
            context.report({ node, messageId: "state" });
          }
        }
      },
    };
  },
};
