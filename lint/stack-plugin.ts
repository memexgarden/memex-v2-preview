/**
 * Lint rules tied to this project's technology choices. They are opinionated
 * and separate from the architecture rules in architecture-plugin.ts: a
 * project with the same architecture but another stack would replace this
 * plugin's configuration, not the architecture rules.
 */
import { contextLogicState } from "./context-logic-state.ts";
import { effectFactory } from "./effect-factory.ts";
import { effectReason } from "./effect-reason.ts";
import { logicDeps } from "./logic-deps.ts";
import { logicRenderReads } from "./logic-render-reads.ts";
import { noEffectRunner } from "./no-effect-runner.ts";
import { describeFile, importVisitors } from "./paths.ts";
import type {
  AstNode,
  CallExpression,
  ExportAllDeclaration,
  ExportNamedDeclaration,
  ImportDeclaration,
  ImportExpression,
  Node,
  Plugin,
  Property,
  Rule,
  Specifier,
  StackOptions,
  VariableDeclarator,
  Vendor,
} from "./plugin-types.ts";
import { responsiveDialog } from "./responsive-dialog.ts";
import { renderHandlerLogic } from "./render-handler-logic.ts";
import { pageClasses, pageImports, cossTypography } from "./ui-rules.ts";

const matches = (vendor: Vendor, source: string) =>
  vendor.packages.some(
    (name) => source === name || source.startsWith(`${name}/`),
  );

const nameOf = (identifier: Specifier["local"]) =>
  identifier?.name ?? identifier?.value;

const vendorImports: Rule<StackOptions> = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Each vendor package is imported only in the layer that wraps it.",
    },
    schema: [{ type: "object" }],
    messages: {
      vendor:
        "'{{source}}' may be imported only in {{where}}. Other code uses it through that layer. See docs/agents/decisions.md.",
    },
  },
  create(context) {
    const options = context.options[0] ?? {};
    const file = describeFile(context.filename ?? context.getFilename());
    if (!file || file.isTestFile) {
      return {};
    }

    const applies = (vendor: Vendor) =>
      !vendor.workspace || file.workspace.endsWith(`/${vendor.workspace}`);

    return importVisitors((node, source) => {
      for (const vendor of options.vendors ?? []) {
        if (
          applies(vendor) &&
          matches(vendor, source) &&
          !vendor.allowedIn.some((pattern) =>
            new RegExp(pattern).test(file.inSrc),
          )
        ) {
          context.report({
            node,
            messageId: "vendor",
            data: { source, where: vendor.where },
          });
        }
      }
    });
  },
};

const noComponentState: Rule<StackOptions> = {
  meta: {
    type: "problem",
    docs: {
      description:
        "React components keep no state and no memos. State goes in a UI Logic.",
    },
    schema: [{ type: "object" }],
    messages: {
      hook: "No component uses {{name}}. Keep state in a UI Logic. See docs/agents/code-architecture.md (Where code belongs).",
      memo: "No component uses {{name}}. Pass `deps` to useLogic as a plain object, compute other values inline, and keep state in a UI Logic. See docs/agents/ui-logic.md.",
      // A check of hook names cannot see `React.useState`. This rule stops each
      // way to get the `React` object, so that it needs no tracking of
      // variables, and `const R = React` does not go around it.
      wholePackage:
        "Import from 'react' by name, so that lint can see each hook. See docs/agents/code-architecture.md (Where code belongs).",
    },
  },
  create(context) {
    const hooks = context.options[0]?.hooks ?? [];
    const memoHooks = context.options[0]?.memoHooks ?? [];
    const file = describeFile(context.filename ?? context.getFilename());
    if (!file || file.isTestFile || !file.workspace.endsWith("/client")) {
      return {};
    }

    const checkName = (node: Node, name: string | undefined) => {
      if (name === "default") {
        context.report({ node, messageId: "wholePackage" });
      } else if (hooks.includes(name)) {
        context.report({ node, messageId: "hook", data: { name } });
      } else if (memoHooks.includes(name)) {
        context.report({ node, messageId: "memo", data: { name } });
      }
    };

    return {
      ImportDeclaration(node: ImportDeclaration) {
        if (node.source.value !== "react" || node.importKind === "type") {
          return;
        }
        for (const specifier of node.specifiers) {
          if (specifier.type !== "ImportSpecifier") {
            context.report({ node: specifier, messageId: "wholePackage" });
          } else if (specifier.importKind !== "type") {
            checkName(specifier, nameOf(specifier.imported));
          }
        }
      },
      ExportNamedDeclaration(node: ExportNamedDeclaration) {
        if (node.source?.value !== "react" || node.exportKind === "type") {
          return;
        }
        for (const specifier of node.specifiers) {
          if (specifier.exportKind !== "type") {
            checkName(specifier, nameOf(specifier.local));
          }
        }
      },
      ExportAllDeclaration(node: ExportAllDeclaration) {
        if (node.source.value === "react" && node.exportKind !== "type") {
          context.report({ node, messageId: "wholePackage" });
        }
      },
      ImportExpression(node: ImportExpression) {
        if (node.source.value === "react") {
          context.report({ node, messageId: "wholePackage" });
        }
      },
      CallExpression(node: CallExpression) {
        if (
          node.callee.name === "require" &&
          node.arguments[0]?.value === "react"
        ) {
          context.report({ node, messageId: "wholePackage" });
        }
      },
    };
  },
};

// Only an object value marks a request. `{ param: raw }` is the parameter
// object of a route whose path parameter is named `param`.
const isParamObjectKey = (member: AstNode) => {
  if (member.type !== "Property") {
    return false;
  }
  const { computed, key, value } = member as unknown as Property;
  return (
    !computed &&
    (key.name ?? key.value) === "param" &&
    value?.type === "ObjectExpression"
  );
};

const isRequestObject = (node: AstNode | null | undefined) =>
  node?.type === "ObjectExpression" &&
  (node.properties ?? []).some((member) => isParamObjectKey(member));

const scopeOf = (node: Node): Node => {
  let scope = node.parent;
  while (
    scope?.parent &&
    ![
      "BlockStatement",
      "Program",
      "ArrowFunctionExpression",
      "FunctionExpression",
      "FunctionDeclaration",
    ].includes(scope.type)
  ) {
    scope = scope.parent;
  }
  return scope ?? node;
};

const encodeApiParams: Rule = {
  meta: {
    type: "problem",
    docs: {
      description: "Each path parameter of an API client call is encoded.",
    },
    schema: [],
    messages: {
      encode:
        "The API client puts path parameters in the URL without encoding. Wrap each value in `encodeApiParam`. See docs/agents/code-architecture.md (Application setup).",
    },
  },
  create(context) {
    // Tests and their fixtures pass IDs that the test made, which need no
    // encoding.
    if (
      /\.test\.tsx?$|\/tests\//.test(context.filename ?? context.getFilename())
    ) {
      return {};
    }

    const constants = new Map<Node, Map<string, AstNode | null | undefined>>();
    const pending: AstNode[] = [];
    const resolve = (
      value: AstNode | null | undefined,
      scope: Node,
      seen = new Set<string>(),
    ): AstNode | null | undefined => {
      if (value?.type !== "Identifier" || !value.name || seen.has(value.name)) {
        return value;
      }
      const init = constants.get(scope)?.get(value.name);
      if (!init) {
        return value;
      }
      seen.add(value.name);
      return resolve(init, scope, seen);
    };
    const checked = new Set<AstNode>();
    const check = (
      params: AstNode | null | undefined,
      scope: Node,
      seen = checked,
    ) => {
      params = resolve(params, scope);
      if (params?.type !== "ObjectExpression" || seen.has(params)) {
        return;
      }
      seen.add(params);
      for (const member of params.properties ?? []) {
        if (member.type === "SpreadElement") {
          check(member.argument, scope, seen);
          continue;
        }
        const value = resolve(member.value, scope);
        const encoded =
          value?.type === "CallExpression" &&
          value.callee?.type === "Identifier" &&
          ["encodeApiParam", "encodeURIComponent"].includes(
            value.callee.name ?? "",
          );
        if (!encoded) {
          context.report({ node: member, messageId: "encode" });
        }
      }
    };

    return {
      Property(node: Property) {
        if (!node.computed && (node.key.name ?? node.key.value) === "param") {
          if (node.value) {
            pending.push(node.value);
          }
        }
      },
      // A call can take `{ param }`, with the object made before the call.
      // A variable with that name can also hold the whole request,
      // `{ param: { … } }`, and `Property` checks its `param` already.
      "Program:exit"() {
        for (const params of pending) {
          check(params, scopeOf(params));
        }
      },
      VariableDeclarator(node: VariableDeclarator) {
        if (
          node.id.type === "Identifier" &&
          node.id.name &&
          (node.parent as Node & { kind?: string })?.kind === "const"
        ) {
          const scope = scopeOf(node);
          const values = constants.get(scope) ?? new Map();
          values.set(node.id.name, node.init);
          constants.set(scope, values);
        }
        if (
          node.id.type === "Identifier" &&
          node.id.name === "param" &&
          !isRequestObject(node.init)
        ) {
          if (node.init) {
            pending.push(node.init);
          }
        }
      },
    };
  },
};

const plugin: Plugin = {
  meta: { name: "stack" },
  rules: {
    "vendor-imports": vendorImports,
    "no-component-state": noComponentState,
    "no-effect-runner": noEffectRunner,
    "logic-render-reads": logicRenderReads,
    "logic-deps": logicDeps,
    "effect-reason": effectReason,
    // `scripts/check-effect.ts` runs this rule on changed operations only.
    "effect-factory": effectFactory,
    "render-handler-logic": renderHandlerLogic,
    "context-logic-state": contextLogicState,
    "encode-api-params": encodeApiParams,
    "page-imports": pageImports,
    "responsive-dialog": responsiveDialog,
    "page-classes": pageClasses,
    "coss-typography": cossTypography,
  },
};

export default plugin;
