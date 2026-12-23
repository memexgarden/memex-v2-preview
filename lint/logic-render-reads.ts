// React Compiler keeps a value that a component computes during render until
// one of its inputs is a new object. A Logic stays the same object while its
// state changes, so a read of `logic.state` or a call of a Logic method during
// render can show an old value. The rule has no types, so it finds a Logic by
// its name and by the hooks that return it.
import { describeFile } from "./paths.ts";
import type {
  AstNode,
  CallExpression,
  MemberExpression,
  Node,
  Rule,
  VariableDeclarator,
} from "./plugin-types.ts";
import { runsInRender } from "./react-render.ts";

const logicName = /^(?:logic|[a-z]\w*Logic)$/;

export const logicRenderReads: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "A component reads the state of a Logic through a hook, never from the Logic during render.",
    },
    schema: [],
    messages: {
      state:
        "Do not read `{{name}}.state` during render. React Compiler keeps the first value while the Logic object stays the same. Use the state from useLogic or useLogicState. See docs/agents/ui-logic.md.",
      call: "Do not call `{{name}}.{{method}}()` during render. React Compiler keeps the first result while the Logic object stays the same. Define the value with this.select in UI Logic and read it with useLogicState. See docs/agents/ui-logic.md.",
    },
  },
  create(context) {
    const file = describeFile(context.filename ?? context.getFilename());
    if (!file || file.isTestFile || !file.workspace.endsWith("/client")) {
      return {};
    }

    // Names that hold a Logic although their name does not say so:
    // `const { logic: notes } = useLogic(...)` and `useLogicState(notes)`.
    const logics = new Set<string>();
    const selections = new Set<Node>();
    const candidates: { node: Node; name: string; method?: string }[] = [];
    const isLogic = (name: string) => logicName.test(name) || logics.has(name);

    return {
      VariableDeclarator(node: VariableDeclarator) {
        const init = node.init;
        if (
          init?.type === "CallExpression" &&
          init.callee?.name === "useLogic" &&
          node.id.type === "ObjectPattern"
        ) {
          for (const member of node.id.properties ?? []) {
            if (member.key?.name === "logic" && member.value?.name) {
              logics.add(member.value.name);
            }
          }
        }
        // `const { state } = logic` reads the state as `logic.state` does.
        if (init?.type === "Identifier" && node.id.type === "ObjectPattern") {
          for (const member of node.id.properties ?? []) {
            if (member.key?.name === "state") {
              candidates.push({ node: member, name: init.name ?? "" });
            }
          }
        }
      },
      CallExpression(node: CallExpression) {
        const argument = node.arguments[0];
        if (node.callee.name !== "useLogicState") {
          return;
        }
        if (argument?.type === "Identifier" && argument.name) {
          logics.add(argument.name);
        }
        // Only the direct argument can bind a key. A call inside the key
        // still reads without a subscription.
        if (
          argument?.type === "CallExpression" &&
          (argument as CallExpression).arguments.length === 1
        ) {
          selections.add(argument);
        }
      },
      MemberExpression(node: MemberExpression) {
        const name = node.object.type === "Identifier" ? node.object.name : "";
        const property = node.computed ? undefined : node.property.name;
        if (!name || !property) {
          return;
        }
        const parent = node.parent as AstNode | undefined;
        if (property === "state") {
          candidates.push({ node, name });
        } else if (
          parent?.type === "CallExpression" &&
          parent.callee === (node as AstNode) &&
          !selections.has(parent)
        ) {
          candidates.push({ node, name, method: property });
        }
      },
      "Program:exit"() {
        for (const { node, name, method } of candidates) {
          if (isLogic(name) && runsInRender(node)) {
            context.report({
              node,
              messageId: method ? "call" : "state",
              data: { name, method },
            });
          }
        }
      },
    };
  },
};
