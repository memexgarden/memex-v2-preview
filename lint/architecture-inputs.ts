import type { CallExpression, Rule } from "./plugin-types.ts";
import { currentFile } from "./architecture-shared.ts";

const SETTER =
  /^(?:(?:set|sync|synchronize)\w*Inputs|(?:sync|synchronize)\w*Props)$/;

export const logicInputs: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Only the owning hook gives inputs to a UI Logic, through receiveInputs().",
    },
    schema: [],
    messages: {
      manual:
        "Do not give inputs to a Logic with `{{name}}()`. Pass them to useLogic as `inputs`, and read them in the Logic as `this.currentInputs`. See docs/agents/ui-logic.md.",
    },
  },
  create(context) {
    const file = currentFile(context);
    // The owning hook in `features/core/logic/` calls receiveInputs(). A test
    // calls it in place of that hook.
    if (!file || file.isTest || file.inSrc.startsWith("features/core/logic/")) {
      return {};
    }
    return {
      CallExpression(node: CallExpression) {
        const { callee } = node;
        const name =
          callee.type === "MemberExpression" && !callee.computed
            ? (callee.property?.name ?? "")
            : "";
        if (name === "receiveInputs" || SETTER.test(name)) {
          context.report({ node, messageId: "manual", data: { name } });
        }
      },
    };
  },
};
