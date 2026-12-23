// Effect workflows run at process boundaries (the shared HTTP handler runner,
// CLI scripts, tests, and central Logic task runners), not directly inside
// backend Logic, HTTP handlers, Services, Storage, or React presentation
// components.
import { describeFile, isListed, type FileDescription } from "./paths.ts";
import type {
  AstNode,
  CallExpression,
  ImportDeclaration,
  Rule,
  VariableDeclarator,
} from "./plugin-types.ts";
import { unwrap } from "./react-render.ts";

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

function unwrapExpression(node: AstNode | null | undefined): AstNode | null {
  let current = unwrap(node);
  while (current?.type === "ChainExpression") {
    current = unwrap(current.expression);
  }
  return current ?? null;
}

const memberPropertyName = (node: AstNode): string | null => {
  if (node.type !== "MemberExpression") {
    return null;
  }
  if (!node.computed) {
    return node.property?.type === "Identifier"
      ? (node.property.name ?? null)
      : null;
  }
  return node.property?.type === "Literal" &&
    typeof node.property.value === "string"
    ? node.property.value
    : null;
};

export const noEffectRunner: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Backend Logic, HTTP handlers outside handler-effect.ts, Services, Storage, and React components do not run Effects directly.",
    },
    schema: [],
    messages: {
      runner:
        "Do not run an Effect with `{{runner}}` in backend Logic, a Service, Storage, or a React component. Return an Effect from backend Logic, Service, and Storage methods, and call Logic actions from components. Run Effects at a boundary such as `executeTask`, `runHandlerEffect`, or a CLI script. See docs/agents/code-architecture.md.",
      handlerRunner:
        "Do not run an Effect directly with `{{runner}}` in an HTTP handler. Use `runHandlerEffect` from `features/core/handlers/handler-effect.ts` so client disconnects map to status 499 instead of server errors. See docs/agents/code-architecture.md.",
    },
  },
  create(context) {
    const file = describeFile(context.filename ?? context.getFilename());
    const messageId = restrictedMessageId(file);
    if (!messageId) {
      return {};
    }

    const packageNamespaces = new Set<string>();
    const effectNamespaces = new Set<string>();
    const runnerBindings = new Map<string, string>();
    const pipeBindings = new Set<string>(["pipe"]);
    const declarators: VariableDeclarator[] = [];
    const calls: CallExpression[] = [];

    const isPackageNamespace = (value: AstNode | null | undefined): boolean => {
      const node = unwrapExpression(value);
      return (
        node?.type === "Identifier" && packageNamespaces.has(node.name ?? "")
      );
    };

    const isEffectNamespace = (value: AstNode | null | undefined): boolean => {
      const node = unwrapExpression(value);
      if (!node) {
        return false;
      }
      if (node.type === "Identifier") {
        return effectNamespaces.has(node.name ?? "");
      }
      return (
        node.type === "MemberExpression" &&
        isPackageNamespace(node.object) &&
        memberPropertyName(node) === "Effect"
      );
    };

    const runnerNameOf = (value: AstNode | null | undefined): string | null => {
      const node = unwrapExpression(value);
      if (!node) {
        return null;
      }
      if (node.type === "Identifier") {
        return runnerBindings.get(node.name ?? "") ?? null;
      }
      if (node.type === "MemberExpression") {
        const property = memberPropertyName(node);
        if (
          property &&
          RUNNER_NAMES.has(property) &&
          isEffectNamespace(node.object)
        ) {
          return property;
        }
      }
      return null;
    };

    const isPipeCall = (callee: AstNode): boolean => {
      const node = unwrapExpression(callee);
      if (!node) {
        return false;
      }
      if (node.type === "Identifier") {
        return pipeBindings.has(node.name ?? "");
      }
      return memberPropertyName(node) === "pipe";
    };

    const collectAliases = () => {
      let changed = true;
      while (changed) {
        changed = false;
        for (const declarator of declarators) {
          const { id, init } = declarator;
          if (!init) {
            continue;
          }
          if (id.type === "Identifier" && id.name) {
            if (!packageNamespaces.has(id.name) && isPackageNamespace(init)) {
              packageNamespaces.add(id.name);
              changed = true;
            }
            if (!effectNamespaces.has(id.name) && isEffectNamespace(init)) {
              effectNamespaces.add(id.name);
              changed = true;
            }
            const runner = runnerNameOf(init);
            if (runner && !runnerBindings.has(id.name)) {
              runnerBindings.set(id.name, runner);
              changed = true;
            }
            continue;
          }
          if (id.type !== "ObjectPattern") {
            continue;
          }
          const fromPackage = isPackageNamespace(init);
          const fromEffect = isEffectNamespace(init);
          if (!fromPackage && !fromEffect) {
            continue;
          }
          for (const member of id.properties ?? []) {
            if (member.type !== "Property" || member.computed) {
              continue;
            }
            const key = member.key?.name ?? member.key?.value;
            const local =
              member.value?.type === "Identifier"
                ? member.value.name
                : undefined;
            if (!key || !local) {
              continue;
            }
            if (
              fromPackage &&
              key === "Effect" &&
              !effectNamespaces.has(local)
            ) {
              effectNamespaces.add(local);
              changed = true;
            }
            if (
              fromEffect &&
              RUNNER_NAMES.has(key) &&
              !runnerBindings.has(local)
            ) {
              runnerBindings.set(local, key);
              changed = true;
            }
          }
        }
      }
    };

    return {
      ImportDeclaration(node: ImportDeclaration) {
        if (node.importKind === "type") {
          return;
        }
        const source = node.source.value;
        if (
          source !== "effect" &&
          source !== "effect/Effect" &&
          source !== "effect/Function"
        ) {
          return;
        }
        for (const specifier of node.specifiers) {
          if (specifier.importKind === "type") {
            continue;
          }
          const local = specifier.local?.name;
          if (!local) {
            continue;
          }
          if (specifier.type === "ImportNamespaceSpecifier") {
            if (source === "effect") {
              packageNamespaces.add(local);
            } else if (source === "effect/Effect") {
              effectNamespaces.add(local);
            }
            continue;
          }
          if (specifier.type !== "ImportSpecifier") {
            continue;
          }
          const imported =
            specifier.imported?.name ?? specifier.imported?.value;
          if (!imported) {
            continue;
          }
          if (source === "effect") {
            if (imported === "Effect") {
              effectNamespaces.add(local);
            } else if (imported === "pipe") {
              pipeBindings.add(local);
            }
          } else if (source === "effect/Effect") {
            if (RUNNER_NAMES.has(imported)) {
              runnerBindings.set(local, imported);
            }
          } else if (source === "effect/Function" && imported === "pipe") {
            pipeBindings.add(local);
          }
        }
      },
      VariableDeclarator(node: VariableDeclarator) {
        if (node.init) {
          declarators.push(node);
        }
      },
      CallExpression(node: CallExpression) {
        calls.push(node);
      },
      "Program:exit"() {
        collectAliases();
        for (const call of calls) {
          const direct = runnerNameOf(call.callee);
          if (direct) {
            context.report({
              node: call,
              messageId,
              data: { runner: direct },
            });
            continue;
          }
          if (isPipeCall(call.callee)) {
            for (const argument of call.arguments) {
              const piped = runnerNameOf(argument);
              if (piped) {
                context.report({
                  node: argument,
                  messageId,
                  data: { runner: piped },
                });
              }
            }
          }
        }
      },
    };
  },
};
