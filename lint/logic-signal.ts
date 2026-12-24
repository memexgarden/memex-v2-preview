// Cleanup of a Logic aborts `this.signal`, and `setState` does nothing after
// that. But async code that waits at an `await` still runs on when the wait
// ends. When it then writes outside the Logic, the write happens for a page
// that is closed: a cache write, a new request, an event, a call of an input
// callback, or a navigation. So after an `await` or `yield*`, such a call must come after
// a check of the signal, or take the signal itself. The same holds for an
// operation function, which runs a part of the Logic outside its class.
import { currentFile } from "./architecture-shared.ts";
import { isLogicClassName, isLogicName } from "./logic-classes.ts";
import {
  memberPath,
  operationFunctions,
  signalNames,
  type SourceCode,
} from "./logic-operations.ts";
import type { AstNode, CallExpression, Node, Rule } from "./plugin-types.ts";
import { signalFlow } from "./logic-signal-flow.ts";
import { signalValues } from "./logic-signal-values.ts";

// Where the operation functions of a UI Logic can be. Other folders hold code
// with no page that closes.
const operationRoles = new Set(["ui", "utils"]);
const navigation = new Map([
  ["location", new Set(["assign", "replace", "reload"])],
  ["history", new Set(["back", "forward", "go", "pushState", "replaceState"])],
]);

const navigates = ([root, first, second]: string[]) =>
  root === "window"
    ? first === "open" ||
      (navigation.get(first ?? "")?.has(second ?? "") ?? false)
    : (navigation.get(root ?? "")?.has(first ?? "") ?? false);

interface ClassNode extends AstNode {
  superClass?: AstNode | null;
}

export const logicSignal: Rule<{ strict?: boolean }> = {
  meta: {
    type: "problem",
    docs: {
      description:
        "After a wait, a UI Logic checks its signal before it writes outside the Logic.",
    },
    schema: [
      {
        type: "object",
        properties: { strict: { type: "boolean" } },
        additionalProperties: false,
      },
    ],
    messages: {
      signal:
        "This call can run after the Logic restarts. Capture `this.signal` before the wait. After the wait, check `if (signal.aborted) return;` or call `signal.throwIfAborted()`. Pass the signal to cancellable reads. Keep it out of submitted writes. See docs/agents/ui-logic.md.",
      operationSignal:
        "This operation can continue after the Logic restarts. Capture the signal from the parameters before the wait. Check it before this call or pass it to a cancellable read. Keep it out of submitted writes. See docs/agents/ui-logic.md.",
      operationWithoutSignal:
        "This operation can continue after the Logic restarts. Give it `signal` or `getSignal`, capture the signal before the wait and check it before this call. See docs/agents/ui-logic.md.",
    },
  },
  create(context) {
    const file = currentFile(context);
    if (!file || file.isTest || !file.workspace.endsWith("/client")) {
      return {};
    }
    const { sourceCode } = context as typeof context & {
      sourceCode: SourceCode;
    };
    const operations = operationFunctions(sourceCode);
    const flow = signalFlow(sourceCode);
    const strict = context.options[0]?.strict === true;
    const classValues = signalValues({
      source: sourceCode,
      flow,
      strict,
      holdsSignal: operations.holdsSignal,
      isContext: undefined,
    });
    const operationValues = signalValues({
      source: sourceCode,
      flow,
      strict,
      holdsSignal: operations.holdsSignal,
      isContext: operations.isContext,
    });
    const source = {
      filename: context.filename ?? context.getFilename(),
      text: sourceCode.text,
    };
    const logicNames = new Map<string, boolean>();
    const calls: CallExpression[] = [];

    const isLogicClass = (node: ClassNode) => {
      if (!node.superClass) {
        return false;
      }
      if (node.superClass.name && isLogicName(node.superClass.name)) {
        return true;
      }
      const { root, keys } = memberPath(sourceCode, node.superClass);
      const name = keys.at(-1) ?? root?.name;
      if (!name) {
        return false;
      }
      // Only a UI Logic has a page that closes, so a background Logic with a
      // base class of the project stays outside the rule.
      const isLogic =
        logicNames.get(name) ??
        (isLogicName(name) ||
          (file.role === "ui" && isLogicClassName(source, name)));
      logicNames.set(name, isLogic);
      return isLogic;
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
      return current ? isLogicClass(current as ClassNode) : false;
    };

    const problemOf = (call: CallExpression) => {
      const { root, keys, aliased } = memberPath(sourceCode, call.callee);
      const [first, second] = keys;
      const isNavigation = navigates([root?.name ?? "", ...keys]);
      // A dependency alias can also hold local data, e.g. items.map().
      const followAliases =
        strict ||
        call.parent?.type === "AwaitExpression" ||
        call.parent?.type === "YieldExpression";
      if (inLogicClass(call)) {
        if (isNavigation) {
          return { messageId: "signal", dependency: false };
        }
        if (root?.type !== "ThisExpression") {
          return undefined;
        }
        if (first === "deps" && (!aliased || followAliases)) {
          return { messageId: "signal", dependency: true };
        }
        return first === "currentInputs" ||
          (first === "events" &&
            (second === "emit" || second === "emitDetached"))
          ? { messageId: "signal", dependency: false }
          : undefined;
      }
      if (!operationRoles.has(file.role ?? "")) {
        return undefined;
      }
      const received = operations.received(call);
      if (!received.size) {
        return undefined;
      }
      const kind = isNavigation
        ? "signal"
        : operations.callKind(call.callee, followAliases);
      if (!kind) {
        return undefined;
      }
      return {
        messageId: received.isDisjointFrom(signalNames)
          ? "operationWithoutSignal"
          : "operationSignal",
        dependency: kind === "dependency",
      };
    };

    return {
      ImportDeclaration: flow.readImport,
      ClassDeclaration(node) {
        if (node.id?.name && isLogicClass(node as ClassNode)) {
          logicNames.set(node.id.name, true);
        }
      },
      TSInterfaceDeclaration(node) {
        operations.declareType(node.id?.name, {
          type: "TSTypeLiteral",
          members: node.body.body,
        } as AstNode);
      },
      TSTypeAliasDeclaration(node) {
        operations.declareType(node.id?.name, node.typeAnnotation);
      },
      MemberExpression(node) {
        operations.readMember(node);
      },
      VariableDeclarator: operations.readPattern,
      CallExpression(node) {
        calls.push(node);
      },
      "Program:exit"() {
        operations.resolveReads();
        calls.forEach(flow.readCall);
        for (const call of calls) {
          const problem = problemOf(call);
          if (!problem) {
            continue;
          }
          const values =
            problem.messageId === "signal" ? classValues : operationValues;
          if (
            !call.arguments.some(values.passesSignal) &&
            flow.unguarded(call, values.isSignal, problem.dependency)
          ) {
            context.report({ node: call, messageId: problem.messageId });
          }
        }
      },
    };
  },
};
