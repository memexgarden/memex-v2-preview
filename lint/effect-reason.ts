// An effect is the last choice in a component. Most effects copy props into
// a Logic, compute a value that render can compute, or load data that the
// Logic can load. A comment that names the outside thing that the effect
// keeps in step makes each new effect give its reason. The message tells the
// reader the alternatives, in the order in which to try them.
import { describeFile } from "./paths.ts";
import type {
  AstNode,
  CallExpression,
  ImportDeclaration,
  Node,
  Rule,
  VariableDeclarator,
} from "./plugin-types.ts";
import { unwrap } from "./react-render.ts";

const effectHooks = new Set([
  "useEffect",
  "useLayoutEffect",
  "useInsertionEffect",
]);
// Words after `Effect:`, so that `// Effect: DOM` is not enough.
const MINIMUM_WORDS = 3;

interface Comment {
  type: string;
  value: string;
  range: [number, number];
  loc: { start: { line: number }; end: { line: number } };
}

interface CommentContext {
  sourceCode: {
    text: string;
    getCommentsBefore(node: Node): Comment[];
  };
}

/** The statement that holds the call, with an `export` around it. */
const statementOf = (node: Node) => {
  let statement = node;
  while (statement.parent && !/Statement$|Declaration$/.test(statement.type)) {
    statement = statement.parent;
  }
  return statement.parent?.type.startsWith("Export")
    ? statement.parent
    : statement;
};

export const effectReason: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Each effect has a comment that names the outside thing it keeps in step.",
    },
    schema: [],
    messages: {
      reason:
        "This effect has no `// Effect:` comment directly above it. An effect is the last choice. Try these first, in this order: (1) read a prop or a value that the Logic derives from its state; (2) a reply to a user action or to a state change of the Logic: do it in that Logic method; (3) a reset when an input changes: do it in the Logic's onInputsChange, or give the component a `key`; (4) loading data: load it in the Logic (onInitialize, executeTask, or onInputsChange); (5) starting or stopping a Logic: use onInitialize, registerCleanup, or onCleanup; (6) a ref that holds the latest callback: move the callback into the Logic. Keep the effect only when it keeps something outside React in step, such as a DOM node, a listener on the window, the document, or an element, a timer, an observer, the router, a widget of another library, or a resource that unmount releases. Then put a line comment directly above the call, with no blank line between: `// Effect: <the outside thing it keeps in step, and why>`, with at least three words after `Effect:`. See docs/agents/ui-logic.md.",
    },
  },
  create(context) {
    const file = describeFile(context.filename ?? context.getFilename());
    if (!file || file.isTestFile || !file.workspace.endsWith("/client")) {
      return {};
    }
    const { sourceCode } = context as unknown as CommentContext;
    // The local names of the effect hooks, and of the `react` object.
    const effects = new Set<string>();
    const reactObjects = new Set<string>();
    const aliases: [string, AstNode][] = [];
    const calls: CallExpression[] = [];

    const isEffect = (value: AstNode | null | undefined): boolean => {
      const node = unwrap(value);
      if (node?.type === "Identifier") {
        return effects.has(node.name ?? "");
      }
      if (node?.type === "MemberExpression") {
        return (
          node.object?.type === "Identifier" &&
          reactObjects.has(node.object.name ?? "") &&
          effectHooks.has(node.property?.name ?? "")
        );
      }
      if (node?.type === "ConditionalExpression") {
        return isEffect(node.consequent) || isEffect(node.alternate);
      }
      if (node?.type === "LogicalExpression") {
        return isEffect(node.left) || isEffect(node.right);
      }
      return false;
    };

    // The line comments directly above the statement, each on its own line.
    const commentsAbove = (statement: Node) => {
      const block: Comment[] = [];
      let line = (statement as AstNode & Comment).loc.start.line;
      for (const comment of sourceCode
        .getCommentsBefore(statement)
        .toReversed()) {
        const lineStart =
          sourceCode.text.lastIndexOf("\n", comment.range[0] - 1) + 1;
        if (
          comment.type !== "Line" ||
          comment.loc.end.line !== line - 1 ||
          sourceCode.text.slice(lineStart, comment.range[0]).trim() !== ""
        ) {
          break;
        }
        block.unshift(comment);
        line = comment.loc.start.line;
      }
      return block;
    };

    const hasReason = (statement: Node) => {
      const block = commentsAbove(statement).map((comment) =>
        comment.value.trim(),
      );
      const start = block.findIndex((text) => text.startsWith("Effect:"));
      if (start === -1) {
        return false;
      }
      const reason = block
        .slice(start)
        // A lint or a type directive below the reason is not part of it.
        .filter(
          (text, index) => index === 0 || !/^(?:oxlint|eslint|@ts-)/.test(text),
        )
        .join(" ")
        .slice("Effect:".length);
      return reason.split(/\s+/).filter(Boolean).length >= MINIMUM_WORDS;
    };

    return {
      ImportDeclaration(node: ImportDeclaration) {
        if (node.source.value !== "react" || node.importKind === "type") {
          return;
        }
        for (const specifier of node.specifiers) {
          const local = specifier.local?.name ?? "";
          if (specifier.type !== "ImportSpecifier") {
            reactObjects.add(local);
          } else if (
            effectHooks.has(
              specifier.imported?.name ?? specifier.imported?.value ?? "",
            )
          ) {
            effects.add(local);
          }
        }
      },
      VariableDeclarator(node: VariableDeclarator) {
        if (node.id.type === "Identifier" && node.id.name && node.init) {
          aliases.push([node.id.name, node.init]);
        }
      },
      CallExpression(node: CallExpression) {
        calls.push(node);
      },
      "Program:exit"() {
        // An alias such as `const useLayout = isBrowser ? useLayoutEffect :
        // useEffect`, also an alias of an alias.
        let added = true;
        while (added) {
          added = false;
          for (const [name, init] of aliases) {
            if (!effects.has(name) && isEffect(init)) {
              effects.add(name);
              added = true;
            }
          }
        }
        for (const call of calls) {
          if (isEffect(call.callee) && !hasReason(statementOf(call))) {
            context.report({ node: call.callee, messageId: "reason" });
          }
        }
      },
    };
  },
};
