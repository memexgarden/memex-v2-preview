// After cleanup, a call to `initialize()` starts a new run and starts the
// plugins again. Only the owner can start a new run.
import { currentFile } from "./architecture-shared.ts";
import type { AstNode, Node, Rule } from "./plugin-types.ts";
import { unwrap } from "./react-render.ts";

const logicNames = new Set(["Logic", "LogicPlugin"]);

const isLogicClass = (node: AstNode) => {
  const base = node.superClass;
  return (
    base?.type === "Identifier" &&
    (logicNames.has(base.name ?? "") || (base.name ?? "").endsWith("Logic"))
  );
};

const inLogicClass = (node: Node) => {
  let current = node.parent;
  while (
    current &&
    current.type !== "ClassDeclaration" &&
    current.type !== "ClassExpression"
  ) {
    current = current.parent;
  }
  return current ? isLogicClass(current as AstNode) : false;
};

export const logicSelfInitialize: Rule = {
  meta: {
    type: "problem",
    docs: { description: "A Logic does not call initialize() on itself." },
    schema: [],
    messages: {
      selfInitialize:
        "Only the owner of a Logic (useLogic, or a test) calls initialize(). After a cleanup, this call starts a second run, so onInitialize and the start work of the plugins run again. To wait for the start, use a flag or a promise that onInitialize sets. See docs/agents/ui-logic.md.",
    },
  },
  create(context) {
    const file = currentFile(context);
    if (!file || file.isTest || !file.workspace.endsWith("/client")) {
      return {};
    }

    return {
      CallExpression(node) {
        const callee = unwrap(node.callee);
        if (
          callee?.type === "MemberExpression" &&
          !callee.computed &&
          callee.object?.type === "ThisExpression" &&
          callee.property?.name === "initialize" &&
          inLogicClass(node)
        ) {
          context.report({ node, messageId: "selfInitialize" });
        }
      },
    };
  },
};
