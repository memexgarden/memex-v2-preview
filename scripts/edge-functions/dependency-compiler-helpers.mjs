import ts from "typescript";

export function isType(node) {
  if (
    ts.isExpressionWithTypeArguments(node) &&
    node.parent?.token === ts.SyntaxKind.ExtendsKeyword &&
    (ts.isClassDeclaration(node.parent.parent) ||
      ts.isClassExpression(node.parent.parent))
  )
    return false;
  return (
    ts.isTypeNode(node) ||
    ts.isInterfaceDeclaration(node) ||
    ts.isTypeAliasDeclaration(node) ||
    ts.isImportTypeNode(node)
  );
}
