import ts from "typescript";
import { propertyName } from "./dependency-compiler-helpers.mjs";

// The interfaces whose properties are injected dependencies (see `#findGroup`).
const dependencyContracts = new Set([
  "CoreServices",
  "BackendServicesModules",
  "EdgeServicesModules",
  "BackendStorageModules",
  "EdgeStorageModules",
  "FunctionHandlerDeps",
  "WrapperDeps",
]);

function declaredName(node) {
  if (!node.name) return undefined;
  if (ts.isComputedPropertyName(node.name))
    return ts.isStringLiteralLike(node.name.expression)
      ? node.name.expression.text
      : undefined;
  return node.name.text;
}

// Most property accesses (`.map`, `.length`) name nothing that the
// application declares. The checker does not have to resolve their types.
export function collectNames(sources) {
  const declared = new Set();
  const contract = new Set();
  const collect = (node, inContract) => {
    const isContract =
      inContract || dependencyContracts.has(propertyName(node));
    const isAssigned =
      ts.isBinaryExpression(node.parent ?? node) &&
      node.parent?.operatorToken?.kind === ts.SyntaxKind.EqualsToken &&
      node.parent.left === node;
    const name =
      ts.isPropertyAccessExpression(node) && !isAssigned
        ? undefined
        : declaredName(node);
    if (name !== undefined) {
      declared.add(name);
      if (isContract) contract.add(name);
    }
    ts.forEachChild(node, (child) => collect(child, isContract));
  };
  for (const source of sources) collect(source, false);
  return { declared, contract };
}
